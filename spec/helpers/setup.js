'use strict'

// The specs never load the real config.js (it points to the production Cosmos DB) nor start the app:
// config and insights are replaced before any module requires them, mail goes to a capturing transport,
// OpenAI calls go to a local fake server and the models are stubbed.
const path = require('path')
const Module = require('module')

const root = path.resolve(__dirname, '..', '..')
const cfgPath = path.join(root, 'config.js')
const insightsPath = path.join(root, 'services', 'insights.js')

global.__mailCapture = []
global.__unhandledRejections = []
global.__fakeOpenAIUrl = 'http://127.0.0.1:1'

const transport = {
  name: 'capture',
  version: '1',
  send(mail, cb) {
    global.__mailCapture.push({ to: mail.data.to, subject: mail.data.subject, html: mail.data.html, text: mail.data.text })
    cb(null, { messageId: 'x' })
  }
}

const fakeConfig = {
  port: 0,
  client_server: 'https://collaborare.example',
  SECRET_TOKEN: 'test-token-secret',
  SECRET_KEY_CRYPTO: 'test-crypto-secret',
  INSIGHTS: '00000000-0000-0000-0000-000000000000',
  Server_Key: 'x',
  blobAccessToken: 'x',
  allowedOrigins: [],
  // unreachable on purpose: the connection fails and must only be logged
  dbaccounts: 'mongodb://127.0.0.1:1/test?serverSelectionTimeoutMS=300',
  TRANSPORTER_OPTIONS: Object.assign(transport, { auth: { user: 'support@example.org' } }),
  OPENAI_API_KEY: 'test-key',
  OPENAI_API_VERSION: '2024-02-15-preview',
  get OPENAI_API_BASE() { return global.__fakeOpenAIUrl }
}

const original = Module._resolveFilename
Module._resolveFilename = function (request, parent, ...rest) {
  if (/(^|[\\/])config(\.js)?$/.test(request) && parent && parent.filename && path.dirname(parent.filename).startsWith(root)) return cfgPath
  return original.call(this, request, parent, ...rest)
}
require.cache[cfgPath] = { id: cfgPath, filename: cfgPath, loaded: true, exports: fakeConfig }
require.cache[insightsPath] = { id: insightsPath, filename: insightsPath, loaded: true, exports: { error() { }, trackEvent() { } } }

process.on('unhandledRejection', (err) => { global.__unhandledRejections.push(err) })
