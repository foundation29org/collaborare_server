// functions for each call of the api on user. Use the user model

'use strict'

const crypto = require('crypto')
// add the user model
const User = require('../../models/user')
const withCallback = require('../../services/dbCallback')
const Diseases = require('../../models/diseases')
const serviceAuth = require('../../services/auth')
const serviceEmail = require('../../services/email')
const { decrypt } = require('../../services/crypt');
const insights = require('../../services/insights')

function login(req, res) {
	// attempt to authenticate user
	req.body.email = (req.body.email).toLowerCase();
	User.getAuthenticated(req.body.email, function (err, user, reason) {
		if (err) return res.status(500).send({ message: err })
		let randomstring = crypto.randomBytes(24).toString('hex');
		let dateTimeLogin = Date.now();
		if (!user) {
			console.log('no user')
			let user = new User()
			user.email = req.body.email
			user.confirmationCode = randomstring
			user.dateTimeLogin = dateTimeLogin
			withCallback(user.save(), (err, userStored) => {
				if (err) {
					insights.error(err);
					return res.status(500).send({ message: `Error creating the user: ${err}` })
				}
				if (userStored) {
					//send email
					serviceEmail.sendEmailLogin(userStored.email, userStored.confirmationCode)
					return res.status(200).send({
						message: 'Check email'
					})
				} else {
					insights.error("The user does not exist");
					return res.status(404).send({ code: 208, message: `The user does not exist` })
				}
			})
			//return res.status(500).send({ message: `Fail` })
			
		} else {
			withCallback(User.findOne({ 'email': req.body.email }), function (err, user2) {
				if (err){
					insights.error(err);
					return res.status(500).send({ message: `Error creating the user: ${err}` })
				}
				if (!user2) {
					return res.status(500).send({ message: `Fail` })
				} else {
					withCallback(User.findByIdAndUpdate(user2._id, { confirmationCode: randomstring, dateTimeLogin: dateTimeLogin }, { returnDocument: 'after' }), (err, userUpdated) => {
						if (err){
							insights.error(err);
							return res.status(500).send({ message: `Error making the request: ${err}` })
						}else{
							if(userUpdated){
								//send email
								serviceEmail.sendEmailLogin(userUpdated.email, userUpdated.confirmationCode)
								return res.status(200).send({
									message: 'Check email'
								})
							}else{
								insights.error("The user does not exist");
								return res.status(404).send({ code: 208, message: `The user does not exist` })
							}
							
						}
						
					})
				}
			})
		}

	})
}
function checkLogin(req, res) {
	// Only plain strings reach the query: an object here would be read as a Mongo operator
	if (typeof req.body.email !== 'string' || typeof req.body.confirmationCode !== 'string' || !req.body.confirmationCode) {
		return res.status(400).send({ message: 'Fail' })
	}
	// The code is single use: it is removed in the same operation that reads it.
	withCallback(User.findOneAndUpdate({ 'email': req.body.email, 'confirmationCode': req.body.confirmationCode }, { $unset: { confirmationCode: 1 } }), function (err, user2) {
		if (err){
			insights.error(err);
			return res.status(500).send({ message: `Error creating the user: ${err}` })
		}
		if (!user2) {
			return res.status(500).send({ message: `Fail` })
		} else {
			var limittime = new Date(); // just for example, can be any other time
			var myTimeSpan = 5*60*1000; // 5 minutes in milliseconds
			limittime.setTime(limittime.getTime() - myTimeSpan);
			if(user2.dateTimeLogin && limittime.getTime() < user2.dateTimeLogin.getTime()){
				return res.status(200).send({
					message: 'You have successfully logged in',
					token: serviceAuth.createToken(user2)
				})
			}else{
				return res.status(200).send({
					message: 'Link expired'
				})
			}
		}
	})
}

function sendMsgValidator(req, res) {
	let userId = decrypt(req.params.userId)
	withCallback(Diseases.findOne({ createdBy: userId}, 'validatorInfo -_id'), (err, disease) => {
		if (err) return res.status(500).send({ message: `Error making the request: ${err}` })
		if (!disease || !disease.validatorInfo || !disease.validatorInfo.contactEmail) return res.status(200).send({ message: `The user does not exist` })

		serviceEmail.sendMailValidator(req.body.email, req.body.subject, req.body.message, disease.validatorInfo.contactEmail)
		.then(response => {
			return res.status(200).send({ message: 'Email sent' })
		}
		)
		.catch(response => {
			insights.error(response);
			res.status(500).send({ message: 'Fail sending email' })
		})
	})
}

function getProfile(req, res) {
	let userId = decrypt(req.params.userId)
	withCallback(Diseases.findOne({ createdBy: userId }, 'validatorInfo -_id'), (err, disease) => {
		if (err) return res.status(500).send({ message: `Error making the request: ${err}` })
		if (!disease) return res.status(200).send({ message: `The user does not exist` })
		res.status(200).send(disease)
	})

	/*User.findById(userId, 'contactEmail web organization country acceptTerms -_id', (err, user) => {
		if (err) return res.status(500).send({ message: `Error making the request: ${err}` })
		if (!user) return res.status(404).send({ message: `The user does not exist` })

		res.status(200).send({ user })
	})*/
}

function updateProfile(req, res) {
	let userId = decrypt(req.params.userId)
	let update = {
		contactEmail: req.body.contactEmail,
		web: req.body.web,
		organization: req.body.organization,
		country: req.body.country,
		acceptTerms: req.body.acceptTerms
	}

	withCallback(Diseases.findOneAndUpdate({ createdBy: userId }, { validatorInfo: update }, { returnDocument: 'after' }), (err, diseaseUpdated) => {
		if (err) return res.status(500).send({ message: `Error making the request: ${err}` })
		if (diseaseUpdated) return res.status(200).send({ message: 'Profile updated ' })
		else{
			let disease = new Diseases()
			disease.createdBy = userId
			disease.validatorInfo = update
			withCallback(disease.save(), (err, diseaseStored) => {
				if (err) return res.status(500).send({ message: `Error creating the user: ${err}` })
				if (diseaseStored) return res.status(200).send({ message: 'Profile updated ' })
				else return res.status(404).send({ message: `The user does not exist` })
			})
		}
	})

	/*User.findByIdAndUpdate(userId, update, { new: true }, (err, userUpdated) => {
		if (err) return res.status(500).send({ message: `Error making the request: ${err}` })
		if (userUpdated) return res.status(200).send({ message: 'Profile updated ' })
		else return res.status(404).send({ message: `The user does not exist` })
	})*/
}

module.exports = {
	login,
	checkLogin,
	sendMsgValidator,
	getProfile,
	updateProfile
}
