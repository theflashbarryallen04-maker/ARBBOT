/** DTO for creating a new encrypted credential. */
export interface CreateCredentialDto {
  /** Exchange identifier (e.g. 'binance', 'bybit', 'phemex'). */
  exchange: string;
  /** Label to distinguish multiple keys for the same exchange. */
  label?: string;
  /** Raw API key — will be encrypted before storage. */
  api_key: string;
  /** Raw API secret — will be encrypted before storage. */
  api_secret: string;
  /** Optional passphrase (required by some exchanges like OKX). */
  passphrase?: string;
  /** User password — used to derive encryption key, NEVER stored. */
  password: string;
}

/** DTO for operations requiring the user's password. */
export interface PasswordDto {
  /** User password for key derivation. */
  password: string;
}
