'use strict'

// Real HTTP requests against the app, with the models stubbed
const http = require('http')
const mongoose = require('mongoose')
const jwt = require('jwt-simple')
const Diseases = require('../models/diseases')
const DiseasesHistory = require('../models/diseases_history')
const User = require('../models/user')
const crypt = require('../services/crypt')
const auth = require('../services/auth')
const emailService = require('../services/email')
const langchain = require('../services/langchain')
const config = require('../config')

const oid = () => new mongoose.Types.ObjectId().toString()

describe('security of the api', () => {
  const origin = 'https://collaborare.example'
  let server, me, other, token, ip = 1

  beforeAll((done) => {
    config.allowedOrigins.push(origin)
    server = http.createServer(require('../app')).listen(0, '127.0.0.1', done)
  })
  afterAll((done) => { server.close(done); server.closeAllConnections() })

  beforeEach(() => {
    ip++
    me = new User({ email: 'me@example.org' })
    other = oid()
    token = auth.createToken(me)
    spyOn(User, 'findById').and.returnValue(Promise.resolve(me))
    spyOn(console, 'log')
  })

  function call(method, path, body, { session = false, from = '10.0.0.' + ip, headers = {} } = {}) {
    const h = Object.assign({ origin, 'x-api-key': config.Server_Key, 'content-type': 'application/json', 'x-forwarded-for': from }, headers)
    if (session) h.authorization = 'Bearer ' + (session === true ? token : session)
    return fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) })
      .then(async (r) => ({ code: r.status, body: await r.json().catch(() => null) }))
  }
  const mine = () => crypt.encrypt(me._id.toString())

  it('checks a long email at once and accepts valid ones', () => {
    const start = Date.now()
    expect(new User({ email: 'a'.repeat(60) + '!@x.yy' }).validateSync()).toBeUndefined()
    expect(Date.now() - start).toBeLessThan(200)
    expect(new User({ email: 'ana+prueba@example.org' }).validateSync()).toBeUndefined()
    expect(new User({ email: 'ana@example' }).validateSync().errors.email).toBeDefined()
  })

  it('checkLogin never sends an operator to the database', async () => {
    spyOn(User, 'findOneAndUpdate').and.returnValue(Promise.resolve(me))
    me.dateTimeLogin = new Date()
    for (const confirmationCode of [{ $ne: null }, { $gt: '' }, ['x'], { a: { $ne: 1 } }, true, '', null]) {
      expect((await call('POST', '/checkLogin', { email: 'me@example.org', confirmationCode })).code).toBe(400)
    }
    expect((await call('POST', '/checkLogin', { email: { $ne: null }, confirmationCode: 'x' })).code).toBe(400)
    expect(User.findOneAndUpdate).not.toHaveBeenCalled()
    const ok = await call('POST', '/checkLogin', { email: 'me@example.org', confirmationCode: 'good' })
    expect(ok.body.token).toBeTruthy()
    expect(User.findOneAndUpdate).toHaveBeenCalledWith({ email: 'me@example.org', confirmationCode: 'good' }, { $unset: { confirmationCode: 1 } })
  })

  it('rejects the sessions issued before the fix and accepts the new ones', async () => {
    spyOn(Diseases, 'findOne').and.returnValue(Promise.resolve({ validatorInfo: {} }))
    const payload = jwt.decode(token, config.SECRET_TOKEN)
    for (const iat of [Date.parse('2026-12-25T13:02:43Z') / 1000, undefined]) {
      const old = jwt.encode(Object.assign({}, payload, { iat }), config.SECRET_TOKEN)
      expect((await call('GET', '/profile/' + mine(), undefined, { session: old })).code).toBe(401)
    }
    expect((await call('GET', '/profile/' + mine(), undefined, { session: true })).code).toBe(200)
  })

  it('a session only reaches its own profile and disease', async () => {
    spyOn(Diseases, 'findOne'); spyOn(Diseases, 'findOneAndUpdate'); spyOn(Diseases, 'findByIdAndUpdate')
    spyOn(DiseasesHistory, 'deleteMany'); spyOn(Diseases, 'findById').and.returnValue({ select: () => Promise.resolve({ createdBy: other }) })
    const his = crypt.encrypt(other)
    const id = oid()
    const s = { session: true }
    expect((await call('GET', '/profile/' + his, undefined, s)).code).toBe(403)
    expect((await call('PUT', '/profile/' + his, { web: 'x' }, s)).code).toBe(403)
    expect((await call('GET', '/disease/' + his, undefined, s)).code).toBe(403)
    expect((await call('POST', '/disease/' + his, { name: 'x' }, s)).code).toBe(403)
    expect((await call('POST', '/share/' + his, { emails: ['a@b.co'] }, s)).code).toBe(403)
    expect((await call('POST', '/deletedisease/' + his, { id }, s)).code).toBe(403)
    expect((await call('POST', '/deletedisease/' + mine(), { id }, s)).code).toBe(403)
    expect((await call('PUT', '/disease/' + id, { items: [{ name: 'a' }] }, s)).code).toBe(403)
    expect((await call('GET', '/profile/not-hex', undefined, s)).code).toBe(403)
    for (const m of ['findOne', 'findOneAndUpdate', 'findByIdAndUpdate']) expect(Diseases[m]).not.toHaveBeenCalled()
    expect(DiseasesHistory.deleteMany).not.toHaveBeenCalled()
  })

  it('the owner can still edit the list and the profile', async () => {
    const doc = new Diseases({ name: 'N', items: [], createdBy: me._id })
    spyOn(Diseases, 'findById').and.returnValue({ select: () => Promise.resolve(doc) })
    spyOn(Diseases, 'findByIdAndUpdate').and.returnValue(Promise.resolve(doc))
    spyOn(DiseasesHistory.prototype, 'save').and.returnValue(Promise.resolve())
    spyOn(Diseases, 'findOneAndUpdate').and.returnValue(Promise.resolve(doc))
    expect((await call('PUT', '/disease/' + oid(), { items: [{ name: 'a' }] }, { session: true })).code).toBe(200)
    expect((await call('PUT', '/disease/' + oid(), { items: 'x' }, { session: true })).code).toBe(400)
    expect((await call('PUT', '/profile/' + mine(), { contactEmail: 'c@d.ef', web: '', organization: 'O', acceptTerms: true }, { session: true })).code).toBe(200)
  })

  it('disease data needs a session', async () => {
    expect((await call('GET', '/disease/' + mine())).code).toBe(403)
    expect((await call('GET', '/selectdisease/ORPHA:1')).code).toBe(403)
  })

  it('share mails the stored disease, not the one in the body', async () => {
    const stored = new Diseases({ name: 'Real', items: [{ name: 'a' }], validatorInfo: { organization: 'Org' }, createdBy: me._id })
    spyOn(Diseases, 'findOne').and.returnValue(Promise.resolve(stored))
    spyOn(emailService, 'sendMailShareDisease').and.returnValue(Promise.resolve('ok'))
    const fake = { name: 'Fake', items: [{ name: 'spam' }], validatorInfo: { organization: 'Bank' } }
    expect((await call('POST', '/share/' + mine(), { emails: ['a@b.co'], comments: 'hi', disease: fake }, { session: true })).code).toBe(200)
    expect(emailService.sendMailShareDisease.calls.mostRecent().args[0].disease.name).toBe('Real')
    expect((await call('POST', '/share/' + mine(), { emails: ['not an email'] }, { session: true })).code).toBe(400)
    expect((await call('POST', '/share/' + mine(), { emails: Array(21).fill('a@b.co') }, { session: true })).code).toBe(400)
  })

  it('limits the access links per address and per ip, and a forged X-Forwarded-For does not help', async () => {
    spyOn(User, 'getAuthenticated').and.callFake((email, cb) => cb(null, { _id: '1' }))
    spyOn(User, 'findOne').and.returnValue(Promise.resolve({ _id: '1' }))
    spyOn(User, 'findByIdAndUpdate').and.returnValue(Promise.resolve({ email: 'v@b.co', confirmationCode: 'c' }))
    spyOn(emailService, 'sendEmailLogin')
    const codes = []
    for (let i = 0; i < 6; i++) codes.push((await call('POST', '/login', { email: 'v@b.co' }, { from: '172.16.0.' + i })).code)
    expect(codes).toEqual([200, 200, 200, 200, 429, 429])
    const spoof = []
    for (let i = 0; i < 12; i++) spoof.push((await call('POST', '/login', { email: `u${i}@b.co` }, { from: `9.9.9.${i}, 203.0.113.7:5${i}` })).code)
    expect(spoof.filter((c) => c === 200).length).toBe(10)
    expect(User.findByIdAndUpdate.calls.first().args[1].confirmationCode).toMatch(/^[0-9a-f]{48}$/)
    expect((await call('POST', '/login', {})).code).toBe(400)
  })

  it('checks and limits the public forms and the preview', async () => {
    spyOn(emailService, 'sendMailSupport').and.returnValue(Promise.resolve('ok'))
    spyOn(langchain, 'generate_items_for_disease')
    expect((await call('POST', '/homesupport/', {})).code).toBe(400)
    expect((await call('POST', '/homesupport/', { userName: 'N', email: 'a@b.co', description: 'd' })).code).toBe(200)
    const codes = []
    for (let i = 0; i < 5; i++) codes.push((await call('POST', '/homesupport/', { email: 'a@b.co', description: 'd' })).code)
    expect(codes.slice(-2)).toEqual([429, 429])
    expect((await call('POST', '/validator/zz', { email: 'a@b.co', message: 'm' }, { from: '10.9.9.9' })).code).toBe(400)
    expect((await call('POST', '/previewDisease/', { id: null, name: 'A'.repeat(5000) })).code).toBe(400)
    expect(langchain.generate_items_for_disease).not.toHaveBeenCalled()
  })

  it('there is a general limit before the session check', async () => {
    const codes = []
    for (let i = 0; i < 43; i++) {
      codes.push(...await Promise.all(Array.from({ length: 14 }, () => call('GET', '/profile/x', undefined, { session: 'bad' }).then((r) => r.code))))
    }
    expect(codes.filter((c) => c === 401).length).toBe(600)
    expect(codes.filter((c) => c === 429).length).toBe(2)
  }, 20000)

  it('the search term is literal text, and oversized or broken bodies do not leak the stack', async () => {
    const q = { collation: () => q, select: () => q, limit: () => q, exec: () => Promise.resolve([]) }
    spyOn(Diseases, 'find').and.returnValue(q)
    expect((await call('GET', '/searchdisease/' + encodeURIComponent('(a+)+$['))).code).toBe(200)
    const regex = Diseases.find.calls.mostRecent().args[0].$or[0].name
    expect(regex.test('x (a+)+$[ y')).toBe(true)
    expect(regex.test('aaaa')).toBe(false)
    expect((await call('POST', '/login', { email: 'x'.repeat(2 * 1024 * 1024) })).code).toBe(413)
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/login`, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: '{bad' })
    expect(r.status).toBe(400)
    expect(await r.text()).not.toContain('node_modules')
  })
})
