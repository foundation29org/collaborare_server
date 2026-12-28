'use strict'

const jwt = require('jwt-simple')
const moment = require('moment')
const config = require('../config')
const crypt = require('./crypt')
const User = require('../models/user')
const withCallback = require('./dbCallback')


// Sessions issued before this moment are rejected: until then checkLogin could be bypassed
const SESSIONS_VALID_FROM = Date.parse('2026-12-25T13:10:00Z') / 1000

function createToken (user){
	var id = user._id.toString();
	var idencrypt= crypt.encrypt(id);
	const payload = {
		//el id siguiente no debería de ser el id privado, así que habrá que cambiarlo
		sub: idencrypt,
		email: user.email,
		iat: moment().unix(),
		exp: moment().add(30, 'days').unix(),
		role: user.role
	}
	return jwt.encode(payload, config.SECRET_TOKEN)
}

function decodeToken(token, roles){
	const decoded = new Promise(async (resolve, reject) => {
		try{
			const payload = jwt.decode(token, config.SECRET_TOKEN)
			if(!(payload.iat >= SESSIONS_VALID_FROM)){
				return reject({
					status: 401,
					message: 'Token expired'
				})
			}
			if(roles.includes(payload.role)){
				let userId= crypt.decrypt(payload.sub);
				await withCallback(User.findById(userId, {"__v" : false, "confirmationCode" : false, "loginAttempts" : false, "confirmed" : false, "lastLogin" : false}), (err, user) => {
					if(err){
						reject({
							status: 403,
							message: 'Hacker!'
						})
					}else{
						if(user){
							// Bloquear una cuenta tambien cierra sus sesiones abiertas
							if(user.blockedaccount){
								return reject({
									status: 403,
									message: 'Account blocked'
								})
							}
							if(user.role!=payload.role || userId!=user._id ){
								reject({
									status: 403,
									message: 'Hacker!'
								})
							}
							//comprobar si el tokenes válido
							if (payload.exp <= moment().unix()){
								reject({
									status: 401,
									message: 'Token expired'
								})
							}
							//si el token es correcto, obtenemos el sub, que es el código del usuario
							var subdecrypt= crypt.decrypt(payload.sub.toString());
							resolve(subdecrypt)

						}else{

							reject({
								status: 403,
								message: 'Hacker!'
							})

						}
					}
				})
			}else{
				reject({
					status: 403,
					message: 'Access denied.'
				})
			}
		}catch (err){
			var messageresult='Invalid Token';
			if(err.message == "Token expired"){
				messageresult = err.message;
			}
			reject({
				status: 401,
				message: messageresult
			})
		}
	})
	return decoded
}

module.exports = {
	createToken,
	decodeToken
}
