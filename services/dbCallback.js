'use strict'

// Mongoose 7+ no longer accepts callbacks. The controllers and the User model keep their callback style
// on top of the promises: withCallback(Model.findOne(...), (err, doc) => { ... })
function withCallback(query, cb) {
	return query.then(function (result) { cb(null, result) }, function (err) { cb(err) })
}

module.exports = withCallback
