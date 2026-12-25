'use strict'

const MAX_KEYS = 20000

// Azure App Service appends the real address at the end of X-Forwarded-For; what comes before is written by the client
function clientIp(req) {
	const forwarded = String(req.headers['x-forwarded-for'] || '').split(',').pop().trim()
	const ip = forwarded || (req.socket && req.socket.remoteAddress) || 'unknown'
	return /^\d+\.\d+\.\d+\.\d+:\d+$/.test(ip) ? ip.split(':')[0] : ip.replace(/^\[(.*)\](:\d+)?$/, '$1')
}

function rateLimit(max, windowMs, getKey = clientIp) {
	const hits = new Map()
	return function (req, res, next) {
		const now = Date.now()
		if (hits.size > MAX_KEYS) {
			for (const [key, hit] of hits) if (hit.reset <= now) hits.delete(key)
			if (hits.size > MAX_KEYS) hits.clear()
		}
		const key = getKey(req)
		let hit = hits.get(key)
		if (!hit || hit.reset <= now) {
			hit = { count: 0, reset: now + windowMs }
			hits.set(key, hit)
		}
		if (++hit.count > max) {
			res.set('Retry-After', String(Math.ceil((hit.reset - now) / 1000)))
			return res.status(429).send({ message: 'Too many requests' })
		}
		next()
	}
}

module.exports = { rateLimit, clientIp }
