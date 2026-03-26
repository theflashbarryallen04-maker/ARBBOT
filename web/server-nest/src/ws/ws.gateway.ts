import { WebSocketGateway, OnGatewayConnection, OnGatewayDisconnect } from '@nestjs/websockets';
import { Logger } from '@nestjs/common';
import { WebSocket } from 'ws';
import { SupabaseService } from '../config/supabase.service';
import { ExchangesService } from '../exchanges/exchanges.service';
import { Action, MarketType } from '../exchanges/exchange.interface';
import { ClientState, SymbolSub, subKey, marketTypeFromAction, computeSpread, computeExitSpread } from './spread-utils';

@WebSocketGateway({ path: '/ws' })
export class WsGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(WsGateway.name);
  readonly clients = new Map<WebSocket, ClientState>();
  readonly subscriptions = new Map<string, SymbolSub>();
  readonly onlineUsers = new Set<string>();
  readonly backgroundSubKeys = new Set<string>();
  readonly backgroundSetupIds = new Set<number>();

  constructor(
    private readonly supabaseService: SupabaseService,
    private readonly exchangesService: ExchangesService,
  ) {}

  /** Send a JSON message to one client. */
  send(ws: WebSocket, msg: object): void {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }

  /** Broadcast a JSON message to a set of clients. */
  broadcast(targets: Set<WebSocket>, msg: object): void {
    const str = JSON.stringify(msg);
    targets.forEach((ws) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(str);
    });
  }

  /** Send a message to all connections of a given user. */
  notifyUser(userId: string, msg: object): void {
    this.clients.forEach((client, ws) => {
      if (client.userId === userId) this.send(ws, msg);
    });
  }

  handleConnection(ws: WebSocket): void {
    const client: ClientState = { ws, userId: null, setupId: null, username: null };
    this.clients.set(ws, client);
    this.send(ws, { type: 'ready' });

    ws.on('message', (data: Buffer) => {
      this.handleMessage(ws, client, data).catch((err: Error) => {
        this.logger.error(`Error handling WS message: ${err.message}`);
      });
    });

    ws.on('error', (err: Error) => {
      this.logger.error(`Client socket error: ${err.message}`);
      ws.terminate();
    });
  }
  handleDisconnect(ws: WebSocket): void {
    const client = this.clients.get(ws);
    if (client?.userId) {
      let hasOther = false;
      this.clients.forEach((c, w) => {
        if (w !== ws && c.userId === client.userId) hasOther = true;
      });
      if (!hasOther) this.onlineUsers.delete(client.userId);
    }
    this.cleanupSubscriptions(ws);
    this.clients.delete(ws);
  }

  /** Ensure a price subscription exists for the given exchange/coin/type. */
  ensureSubscription(exchange: string, coin: string, type: MarketType, ws?: WebSocket): void {
    const key = subKey(exchange, coin, type);
    if (!this.subscriptions.has(key)) {
      const adapter = this.exchangesService.getExchange(exchange);
      if (!adapter) return;

      const sub: SymbolSub = {
        exchange, symbol: coin, type,
        price: { bid: 0, ask: 0, updatedAt: 0 },
        clients: new Set(),
        unsubscribeFn: adapter.subscribePrice(coin, type, (update) => {
          sub.price = { ...update, updatedAt: Math.floor(Date.now() / 1000) };
          this.broadcast(sub.clients, {
            type: 'price_update', exchange, symbol: coin,
            marketType: type, bid: update.bid, ask: update.ask,
          });
          this.notifySpreadUpdate(exchange, coin);
        }),
      };
      this.subscriptions.set(key, sub);
    }
    if (ws) this.subscriptions.get(key)!.clients.add(ws);
  }

  /** Get the Supabase setup row for a client, or null. */
  async getSetupForClient(client: ClientState): Promise<Record<string, unknown> | null> {
    if (!client.setupId) return null;
    const supabase = this.supabaseService.getClient();
    const { data } = await supabase
      .from('setups').select('*').eq('id', client.setupId).single();
    return data;
  }

  /** Compute and send spread_update for a specific setup to one client. */
  sendSpreadForSetup(ws: WebSocket, setup: Record<string, unknown>): void {
    const coin = String(setup['coin'] ?? '').toUpperCase();
    const keyA = subKey(String(setup['exchange_a']), coin, marketTypeFromAction(String(setup['action_a'])));
    const keyB = subKey(String(setup['exchange_b']), coin, marketTypeFromAction(String(setup['action_b'])));
    const subA = this.subscriptions.get(keyA);
    const subB = this.subscriptions.get(keyB);
    if (!subA?.price.bid || !subB?.price.bid) return;

    const actionA = String(setup['action_a']) as Action;
    const actionB = String(setup['action_b']) as Action;
    const entry = computeSpread(actionA, actionB, subA.price.bid, subA.price.ask, subB.price.bid, subB.price.ask);
    const exit = computeExitSpread(actionA, actionB, subA.price.bid, subA.price.ask, subB.price.bid, subB.price.ask);
    this.send(ws, { type: 'spread_update', entrySpread: entry, exitSpread: exit });
  }

  /** Subscribe a client to a setup's price feeds. */
  async subscribeClient(ws: WebSocket, setupId: number): Promise<void> {
    const supabase = this.supabaseService.getClient();
    const { data: setup } = await supabase
      .from('setups').select('*').eq('id', setupId).single();
    if (!setup?.coin || !setup.exchange_a || !setup.exchange_b) return;

    const client = this.clients.get(ws);
    if (!client) return;
    client.setupId = setupId;

    const coin = String(setup.coin).toUpperCase();
    this.ensureSubscription(String(setup.exchange_a), coin, marketTypeFromAction(String(setup.action_a)), ws);
    this.ensureSubscription(String(setup.exchange_b), coin, marketTypeFromAction(String(setup.action_b)), ws);
    this.sendSpreadForSetup(ws, setup);
  }

  private notifySpreadUpdate(exchange: string, coin: string): void {
    this.clients.forEach((client, ws) => {
      if (!client.setupId) return;
      this.getSetupForClient(client).then((setup) => {
        if (!setup || String(setup['coin'] ?? '').toUpperCase() !== coin) return;
        this.sendSpreadForSetup(ws, setup);
      }).catch((err: Error) => {
        this.logger.error(`Spread notify error: ${err.message}`);
      });
    });
  }

  private async handleMessage(ws: WebSocket, client: ClientState, data: Buffer): Promise<void> {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(data.toString()) as Record<string, unknown>;
    } catch {
      this.logger.warn('Invalid JSON from client');
      return;
    }

    if (msg['type'] === 'ping') { this.send(ws, { type: 'pong' }); return; }

    if (msg['type'] === 'auth') await this.handleAuth(ws, client, String(msg['token'] ?? ''));
    else if (msg['type'] === 'subscribe' && client.userId && msg['setupId']) {
      await this.handleSubscribe(ws, client, Number(msg['setupId']));
    } else if (msg['type'] === 'unsubscribe') client.setupId = null;
  }

  private async handleAuth(ws: WebSocket, client: ClientState, token: string): Promise<void> {
    const supabase = this.supabaseService.getClient();
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data.user) { this.send(ws, { type: 'auth_error', message: 'Invalid token' }); return; }

    const userId = data.user.id;
    const { data: profile } = await supabase
      .from('profiles').select('username').eq('id', userId).single();
    client.userId = userId;
    client.username = profile?.username ?? null;
    this.onlineUsers.add(userId);
    this.send(ws, { type: 'auth_ok', userId });

    const { data: setup } = await supabase
      .from('setups').select('id').eq('user_id', userId).limit(1).single();
    if (setup) await this.subscribeClient(ws, setup.id);
  }

  private async handleSubscribe(ws: WebSocket, client: ClientState, setupId: number): Promise<void> {
    const supabase = this.supabaseService.getClient();
    const { data } = await supabase
      .from('setups').select('id').eq('id', setupId).eq('user_id', client.userId!).single();
    if (data) await this.subscribeClient(ws, data.id);
  }

  private cleanupSubscriptions(ws: WebSocket): void {
    this.subscriptions.forEach((sub, key) => {
      sub.clients.delete(ws);
      if (sub.clients.size === 0 && !this.backgroundSubKeys.has(key)) {
        sub.unsubscribeFn();
        this.subscriptions.delete(key);
      }
    });
  }
}
