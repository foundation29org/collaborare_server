'use strict'

const mongoose = require ('mongoose')
const config = require('./config')

// retryWrites off: Cosmos DB (Mongo API) does not support retryable writes
const conndbaccounts = mongoose.createConnection(config.dbaccounts, { retryWrites: false })
// Mongoose 8 leaves a failed initial connection as an unhandled rejection, which ends the process on
// Node 22. Log it instead; the driver keeps retrying server selection on each operation.
conndbaccounts.asPromise().catch((err) => console.error('MongoDB connection error:', err.message))
conndbaccounts.on('error', (err) => console.error('MongoDB connection error:', err.message))

module.exports = {
	conndbaccounts
}
