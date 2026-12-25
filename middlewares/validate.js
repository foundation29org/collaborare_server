'use strict'

const mongoose = require('mongoose')
const Diseases = require('../models/diseases')
const { decrypt } = require('../services/crypt')
const insights = require('../services/insights')

const EMAIL = /^[^\s@<>,;:"()[\]\\]{1,64}@[^\s@<>,;:"()[\]\\]{1,190}\.[^\s@<>,;:"()[\]\\.]{2,24}$/
const OBJECT_ID = /^[0-9a-f]{24}$/i

const isEmail = (value) => typeof value === 'string' && EMAIL.test(value.trim())

function hasOperator(value, depth = 0) {
	if (value === null || typeof value !== 'object') return false
	if (depth > 20) return true
	return Object.keys(value).some((key) => key.startsWith('$') || hasOperator(value[key], depth + 1))
}

// Mongo operators ({ "$ne": null }) are never legitimate in a body. Before this, checkLogin accepted them
// in place of the access code and returned a session for any account.
function rejectOperators(req, res, next) {
	if (hasOperator(req.body)) return res.status(400).send({ message: 'Invalid request' })
	next()
}

// fields: { name: { max, required, email } }. Every listed field must be a plain string.
function strings(fields) {
	return function (req, res, next) {
		const body = req.body || {}
		for (const [name, rule] of Object.entries(fields)) {
			const value = body[name]
			if (value === undefined || value === null || value === '') {
				if (rule.required) return res.status(400).send({ message: `Invalid ${name}` })
				continue
			}
			if (typeof value !== 'string' || value.length > rule.max || (rule.email && !isEmail(value))) {
				return res.status(400).send({ message: `Invalid ${name}` })
			}
		}
		next()
	}
}

function decryptUserId(req) {
	try {
		const id = decrypt(req.params.userId)
		return OBJECT_ID.test(id) ? id : null
	} catch (err) {
		return null
	}
}

function validUserId(req, res, next) {
	if (!decryptUserId(req)) return res.status(400).send({ message: 'Invalid user' })
	next()
}

// The user in the URL must be the one of the session (req.user, set by the auth middleware)
function sameUser(req, res, next) {
	const id = decryptUserId(req)
	if (!id || !req.user || id !== String(req.user)) return res.status(403).send({ message: 'Access denied.' })
	next()
}

function ownDisease(getId) {
	return async function (req, res, next) {
		const id = getId(req)
		if (typeof id !== 'string' || !mongoose.isValidObjectId(id)) return res.status(400).send({ message: 'Invalid disease' })
		try {
			const disease = await Diseases.findById(id).select('createdBy')
			if (!disease || String(disease.createdBy) !== String(req.user)) return res.status(403).send({ message: 'Access denied.' })
			next()
		} catch (err) {
			insights.error(err)
			res.status(500).send({ message: 'Error making the request' })
		}
	}
}

// The mail is built from the stored disease of the user, not from the one sent in the body
async function shareRequest(req, res, next) {
	const emails = req.body.emails
	if (!Array.isArray(emails) || emails.length < 1 || emails.length > 20 || !emails.every(isEmail)) {
		return res.status(400).send({ message: 'Invalid emails' })
	}
	try {
		const disease = await Diseases.findOne({ createdBy: String(req.user) })
		if (!disease || !disease.name || !disease.validatorInfo || !Array.isArray(disease.items)) {
			return res.status(400).send({ message: 'Nothing to share' })
		}
		req.body = { emails: emails.map((email) => email.trim()), comments: req.body.comments || '', disease }
		next()
	} catch (err) {
		insights.error(err)
		res.status(500).send({ message: 'Error making the request' })
	}
}

function items(req, res, next) {
	const list = req.body.items
	const ok = Array.isArray(list) && list.length <= 200 &&
		list.every((item) => item && typeof item === 'object' && typeof item.name === 'string' && item.name.length <= 2000)
	if (!ok) return res.status(400).send({ message: 'Invalid items' })
	next()
}

module.exports = { rejectOperators, strings, validUserId, sameUser, ownDisease, shareRequest, items }
