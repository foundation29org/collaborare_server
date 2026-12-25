/*
* EXPRESS CONFIGURATION FILE
*/
'use strict'

const express = require('express')
const compression = require('compression');
const bodyParser = require('body-parser');
const app = express()
app.use(compression());
const api = require ('./routes')
const path = require('path')
const config= require('./config')
const allowedOrigins = config.allowedOrigins;
const insights = require('./services/insights')
const { rejectOperators } = require('./middlewares/validate')

// Rutas comunes de bots/ataques (para identificar pero no ignorar el tracking)
const knownBotRoutes = [
  '/wp-login.php',
  '/wp-admin',
  '/wp-content',
  '/wp-includes',
  '/xmlrpc.php',
  '/.env',
  '/admin',
  '/administrator',
  '/phpmyadmin',
  '/.git',
  '/.well-known',
  '/.htaccess',
  '/config.php',
  '/wp-config.php'
];

function isKnownBotRoute(url) {
  return knownBotRoutes.some(route => url.toLowerCase().includes(route.toLowerCase()));
}

function setCrossDomain(req, res, next) {
  const origin = req.headers.origin;
  if (allowedOrigins.includes(origin) || req.method === 'GET' || req.method === 'HEAD'){
    res.header('Access-Control-Allow-Origin', origin);
    res.header('Access-Control-Allow-Methods', 'HEAD,GET,PUT,POST,DELETE,OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, Access-Control-Allow-Origin, Accept, Accept-Language, Origin, User-Agent, x-api-key');
    next();
  }else{
     const clientIp = req.headers['x-forwarded-for'] || req.connection.remoteAddress;
     const cleanIp = clientIp ? clientIp.split(':')[0] : 'unknown';
     const isBotRoute = isKnownBotRoute(req.url);
     
     // Trackear en Azure Insights (sin enviar emails)
     const securityEvent = {
       type: 'UnauthorizedOriginAccess',
       method: req.method,
       url: req.url,
       origin: origin || 'none',
       ip: cleanIp,
       userAgent: req.headers['user-agent'] || 'unknown',
       isKnownBotRoute: isBotRoute,
       timestamp: new Date().toISOString()
     };
     
     insights.error(JSON.stringify(securityEvent));
     
     res.status(401).json({ error: 'Origin not allowed' });
  }
}

app.use(bodyParser.urlencoded({limit: '1mb', extended: false}))
app.use(bodyParser.json({limit: '1mb'}))
app.use(setCrossDomain);
app.use(rejectOperators);

// use the forward slash with the module api api folder created routes
app.use('/api',api)

app.use('/apidoc',express.static('apidoc', {'index': ['index.html']}))

/*app.use(express.static(path.join(__dirname, 'apidoc')));*/
/*app.get('/doc', function (req, res) {
    res.sendFile('apidoc/index.html', { root: __dirname });
 });*/

//ruta angular, poner carpeta dist publica
app.use(express.static(path.join(__dirname, 'dist')));
//app.use(express.static(path.join(__dirname, 'raito_resources')));
// Send all other requests to the Angular app
app.get('*', function (req, res, next) {
    res.sendFile('dist/index.html', { root: __dirname });
 });

// Errors keep their status but never send the stack to the client
app.use(function (err, req, res, next) {
  const status = err.status || err.statusCode || 500;
  if (status >= 500) insights.error(err);
  if (res.headersSent) return next(err);
  res.status(status).send({ message: status >= 500 ? 'Internal error' : 'Invalid request' });
});

module.exports = app
