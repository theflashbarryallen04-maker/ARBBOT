import { db } from './db'
import { logToDb, registerNotify } from './server-log'

function test(name: string, fn: () => void) {
  try {
    fn()
    console.log(`PASS: ${name}`)
  } catch (e: any) {
    console.error(`FAIL: ${name} -- ${e.message}`)
    process.exitCode = 1
  }
}

function assert(actual: unknown, expected: unknown, label: string) {
  if (actual !== expected) throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
}

// Clean up test data before and after
function cleanup() {
  db.prepare("DELETE FROM server_logs WHERE source = 'test'").run()
}

cleanup()

test('logToDb writes info to DB', () => {
  logToDb('info', 'test', 'hello info', 'some details')
  const row = db.prepare("SELECT * FROM server_logs WHERE source = 'test' AND level = 'info' ORDER BY id DESC LIMIT 1").get() as any
  assert(row.level, 'info', 'level')
  assert(row.source, 'test', 'source')
  assert(row.message, 'hello info', 'message')
  assert(row.details, 'some details', 'details')
  assert(row.user_id, null, 'user_id')
})

test('logToDb writes warn to DB', () => {
  logToDb('warn', 'test', 'hello warn')
  const row = db.prepare("SELECT * FROM server_logs WHERE source = 'test' AND level = 'warn' ORDER BY id DESC LIMIT 1").get() as any
  assert(row.level, 'warn', 'level')
  assert(row.message, 'hello warn', 'message')
  assert(row.details, null, 'details null')
})

test('logToDb writes error with userId to DB', () => {
  logToDb('error', 'test', 'something broke', 'stack trace', 42)
  const row = db.prepare("SELECT * FROM server_logs WHERE source = 'test' AND level = 'error' ORDER BY id DESC LIMIT 1").get() as any
  assert(row.level, 'error', 'level')
  assert(row.user_id, 42, 'user_id')
  assert(row.details, 'stack trace', 'details')
})

test('registerNotify is called on error with userId', () => {
  let called = false
  let receivedUserId = 0
  let receivedMsg: any = null

  registerNotify((userId, msg) => {
    called = true
    receivedUserId = userId
    receivedMsg = msg
  })

  logToDb('error', 'test', 'notify test error', undefined, 99)

  assert(called, true, 'notifyFn called')
  assert(receivedUserId, 99, 'notifyFn userId')
  assert(receivedMsg.type, 'error_event', 'msg type')
  assert(receivedMsg.source, 'test', 'msg source')
  assert(receivedMsg.message, 'notify test error', 'msg message')
})

test('registerNotify NOT called on error without userId', () => {
  let called = false
  registerNotify((_userId, _msg) => { called = true })

  logToDb('error', 'test', 'error no user')
  assert(called, false, 'notifyFn not called')
})

test('registerNotify NOT called on info level', () => {
  let called = false
  registerNotify((_userId, _msg) => { called = true })

  logToDb('info', 'test', 'info with user', undefined, 1)
  assert(called, false, 'notifyFn not called for info')
})

cleanup()
console.log('All server-log tests complete.')
