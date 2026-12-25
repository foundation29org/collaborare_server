// file that contains the routes of the api
'use strict'

const express = require('express')

const userCtrl = require('../controllers/all/user')

const supportCtrl = require('../controllers/all/support')
const feedbackDevCtrl = require('../controllers/all/feedback_dev')
const diseaseCtrl = require('../controllers/all/diseases')

const auth = require('../middlewares/auth')
const roles = require('../middlewares/roles')
const { rateLimit } = require('../middlewares/rateLimit')
const { strings, validUserId, sameUser, ownDisease, shareRequest, items } = require('../middlewares/validate')
const api = express.Router()
const config= require('../config')
const myApiKey = config.Server_Key;

const checkApiKey = (req, res, next) => {
    // Permitir explícitamente solicitudes de tipo OPTIONS para el "preflight" de CORS
    if (req.method === 'OPTIONS') {
      return next();
    } else {
      const apiKey = req.get('x-api-key');
      if (apiKey && apiKey === myApiKey) {
        return next();
      } else {
        return res.status(401).json({ error: 'API Key no válida o ausente' });
      }
    }
  };

const MINUTE = 60 * 1000
const onlyUser = auth(roles.OnlyUser)
// loginMail comes after strings(), so email is already a valid string
const loginIp = rateLimit(10, 15 * MINUTE)
const loginMail = rateLimit(4, 15 * MINUTE, (req) => req.body.email.trim().toLowerCase())
const checkLimit = rateLimit(30, 15 * MINUTE)
const publicMail = rateLimit(5, 60 * MINUTE)
const userMail = rateLimit(20, 60 * MINUTE, (req) => String(req.user))
const aiLimit = rateLimit(30, 60 * MINUTE)
const searchLimit = rateLimit(300, 10 * MINUTE)

// General limit, before any session check or query
api.use(rateLimit(600, 10 * MINUTE))

const diseaseBody = strings({ id: { max: 40 }, name: { max: 200, required: true } })

// user routes, using the controller user, this controller has methods
//routes for login-logout
api.post('/login', checkApiKey, loginIp, strings({ email: { max: 254, required: true, email: true } }), loginMail, userCtrl.login)
api.post('/checkLogin', checkApiKey, checkLimit, strings({ email: { max: 254, required: true }, confirmationCode: { max: 200, required: true } }), userCtrl.checkLogin)

api.post('/validator/:userId', publicMail, validUserId, strings({ email: { max: 254, required: true, email: true }, subject: { max: 200 }, message: { max: 5000, required: true } }), userCtrl.sendMsgValidator)
api.get('/profile/:userId', onlyUser, sameUser, userCtrl.getProfile)
api.put('/profile/:userId', onlyUser, sameUser, strings({ contactEmail: { max: 254, email: true }, web: { max: 300 }, organization: { max: 200 }, country: { max: 100 } }), userCtrl.updateProfile)

//Support
api.post('/homesupport/', publicMail, strings({ email: { max: 254, required: true, email: true }, userName: { max: 200 }, description: { max: 5000, required: true } }), supportCtrl.sendMsgLogoutSupport)


//service feedback
api.post('/feedbackdev', onlyUser, checkApiKey, userMail, strings({ subject: { max: 200 } }), feedbackDevCtrl.sendMsgDev)

//disease
api.get('/selectdisease/:id', onlyUser, diseaseCtrl.selectDisease)
api.get('/disease/:userId', onlyUser, sameUser, diseaseCtrl.getDisease)
api.put('/disease/:id', onlyUser, ownDisease((req) => req.params.id), items, diseaseCtrl.updateDisease)
api.post('/disease/:userId', onlyUser, sameUser, aiLimit, diseaseBody, diseaseCtrl.saveDisease)
api.post('/deletedisease/:userId', onlyUser, sameUser, ownDisease((req) => req.body.id), diseaseCtrl.deleteDisease)
api.post('/share/:userId', onlyUser, sameUser, userMail, strings({ comments: { max: 5000 } }), shareRequest, diseaseCtrl.shareDisease)
api.post('/previewDisease', aiLimit, diseaseBody, diseaseCtrl.previewDisease)

api.get('/searchdisease/:id', searchLimit, diseaseCtrl.searchDisease)
api.get('/validateddiseases', searchLimit, diseaseCtrl.validatedDiseases)

/*api.get('/testToken', auth, (req, res) => {
	res.status(200).send(true)
})*/
//ruta privada
api.get('/private', auth(roles.All), checkApiKey, (req, res) => {
	res.status(200).send({ message: 'You have access' })
})

module.exports = api
