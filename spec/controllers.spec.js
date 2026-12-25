'use strict'

// Mongoose 8 no longer takes callbacks. These specs stub the model layer (no database, no config.js) and check
// that the controllers, the User model and the auth service behave as they did with Mongoose 4.
const mongoose = require('mongoose')
const Diseases = require('../models/diseases')
const DiseasesHistory = require('../models/diseases_history')
const User = require('../models/user')
const crypt = require('../services/crypt')
const auth = require('../services/auth')
const langchain = require('../services/langchain')
const emailService = require('../services/email')
const diseasesCtrl = require('../controllers/all/diseases')
const userCtrl = require('../controllers/all/user')
const list = require('../models/Final_List_200.json')

function run(fn, req) {
  return new Promise((resolve) => {
    const res = { statusCode: null, status(c) { this.statusCode = c; return this }, send(b) { resolve({ code: this.statusCode, body: b }); return this } }
    fn(req, res)
  })
}
const tick = (ms = 20) => new Promise(r => setTimeout(r, ms))
const oid = () => new mongoose.Types.ObjectId()
const query = (result) => { const q = { collation() { return q }, select() { return q }, limit() { return q }, exec() { return result instanceof Error ? Promise.reject(result) : Promise.resolve(result) } }; return q }

describe('database connection', () => {
  it('a failed initial connection is only logged, not an unhandled rejection', async () => {
    spyOn(console, 'error')
    await tick(700)
    expect(global.__unhandledRejections.length).toBe(0)
  })
})

describe('diseases controller', () => {
  const uid = oid().toString()
  const userId = crypt.encrypt(uid)

  it('previewDisease builds the preview from the local list or from the model', async () => {
    const item = list[0]
    spyOn(langchain, 'generate_items_for_disease').and.returnValue(Promise.resolve({ text: '[{"name":"One"}]' }))
    const fromList = await run(diseasesCtrl.previewDisease, { body: { id: item.id, name: item.name } })
    expect(fromList.code).toBe(200)
    expect(fromList.body.disease.name).toBe(item.name)
    expect(langchain.generate_items_for_disease).not.toHaveBeenCalled()
    const generated = await run(diseasesCtrl.previewDisease, { body: { id: 'ORPHA:0000000', name: 'Unlisted' } })
    expect(generated.code).toBe(200)
    expect(generated.body.disease.items.map(i => i.name)).toEqual(['One'])
  })

  it('shareDisease mails the opinion request and answers 500 when the mail fails', async () => {
    spyOn(emailService, 'sendMailShareDisease').and.returnValue(Promise.resolve('ok'))
    expect((await run(diseasesCtrl.shareDisease, { body: { emails: ['a@b.co'] } })).body.message).toBe('Email sent')
    emailService.sendMailShareDisease.and.returnValue(Promise.reject({ status: 401 }))
    expect((await run(diseasesCtrl.shareDisease, { body: { emails: ['a@b.co'] } })).code).toBe(500)
  })

  it('getDisease finds by createdBy, answers 200 when missing and 500 on error', async () => {
    spyOn(Diseases, 'findOne').and.returnValue(Promise.resolve({ name: 'Marfan' }))
    const ok = await run(diseasesCtrl.getDisease, { params: { userId } })
    expect(ok.code).toBe(200)
    expect(ok.body.disease.name).toBe('Marfan')
    expect(Diseases.findOne).toHaveBeenCalledWith({ createdBy: uid })
    Diseases.findOne.and.returnValue(Promise.resolve(null))
    expect((await run(diseasesCtrl.getDisease, { params: { userId } })).body.message).toContain('does not exist')
    Diseases.findOne.and.returnValue(Promise.reject(new Error('db')))
    expect((await run(diseasesCtrl.getDisease, { params: { userId } })).code).toBe(500)
  })

  it('selectDisease finds by orpha code', async () => {
    spyOn(Diseases, 'findOne').and.returnValue(Promise.resolve({ id: 'ORPHA:558', createdBy: 'u1', validatorInfo: { contactEmail: 'c@d.ef', web: 'w' } }))
    const r = await run(diseasesCtrl.selectDisease, { params: { id: 'ORPHA:558' } })
    expect(r.body.disease.id).toBe('ORPHA:558')
    expect(r.body.disease.createdBy).toBeUndefined()
    expect(r.body.disease.validatorInfo).toEqual({ web: 'w' })
    expect(Diseases.findOne).toHaveBeenCalledWith({ id: 'ORPHA:558' })
  })

  it('updateDisease saves a history copy and keeps answering 200 if that save fails', async () => {
    const doc = new Diseases({ id: 'ORPHA:1', name: 'N', items: [{ name: 'a' }], createdBy: oid() })
    spyOn(Diseases, 'findByIdAndUpdate').and.returnValue(Promise.resolve(doc))
    spyOn(DiseasesHistory.prototype, 'save').and.returnValue(Promise.reject(new Error('db')))
    spyOn(console, 'error')
    const r = await run(diseasesCtrl.updateDisease, { params: { id: 'x' }, body: { items: [{ name: 'b' }] } })
    expect(r.code).toBe(200)
    await tick()
    expect(global.__unhandledRejections.length).toBe(0)
    expect(Diseases.findByIdAndUpdate.calls.mostRecent().args[2]).toEqual({ returnDocument: 'after' })
    Diseases.findByIdAndUpdate.and.returnValue(Promise.resolve(null))
    expect((await run(diseasesCtrl.updateDisease, { params: { id: 'x' }, body: { items: [] } })).code).toBe(404)
  })

  it('deleteDisease blanks the disease, removes the history of the user and answers 200', async () => {
    const doc = new Diseases({ id: 'ORPHA:1', name: 'N', items: [{ name: 'a' }], createdBy: oid() })
    spyOn(Diseases, 'findById').and.returnValue(Promise.resolve(doc))
    spyOn(Diseases.prototype, 'save').and.callFake(function () { return Promise.resolve(this) })
    spyOn(DiseasesHistory, 'deleteMany').and.returnValue(Promise.resolve({}))
    const r = await run(diseasesCtrl.deleteDisease, { body: { id: 'x' }, params: { userId } })
    expect(r.code).toBe(200)
    expect(r.body.message).toContain('Deleted disease')
    expect(doc.name).toBe('')
    expect(DiseasesHistory.deleteMany).toHaveBeenCalledWith({ createdBy: uid })
    Diseases.findById.and.returnValue(Promise.resolve(null))
    expect((await run(diseasesCtrl.deleteDisease, { body: { id: 'x' }, params: { userId } })).code).toBe(404)
  })

  it('saveDisease fills the disease from the local list without calling the model', async () => {
    const item = list[0]
    const doc = new Diseases({ createdBy: uid })
    spyOn(Diseases, 'findOne').and.returnValue(Promise.resolve(doc))
    spyOn(Diseases.prototype, 'save').and.callFake(function () { return Promise.resolve(this) })
    spyOn(DiseasesHistory.prototype, 'save').and.returnValue(Promise.resolve())
    spyOn(langchain, 'generate_items_for_disease')
    const r = await run(diseasesCtrl.saveDisease, { params: { userId }, body: { id: item.id, name: item.name } })
    expect(r.code).toBe(200)
    expect(r.body.message).toBe('Data saved successfully')
    expect(doc.name).toBe(item.name)
    expect(langchain.generate_items_for_disease).not.toHaveBeenCalled()
  })

  it('saveDisease asks the model for diseases that are not in the list and stores the items', async () => {
    const doc = new Diseases({ createdBy: uid })
    spyOn(Diseases, 'findOne').and.returnValue(Promise.resolve(doc))
    spyOn(Diseases.prototype, 'save').and.callFake(function () { return Promise.resolve(this) })
    spyOn(DiseasesHistory.prototype, 'save').and.returnValue(Promise.resolve())
    spyOn(langchain, 'generate_items_for_disease').and.returnValue(Promise.resolve({ text: '[{"name":"One"},{"name":"Two"}]' }))
    const r = await run(diseasesCtrl.saveDisease, { params: { userId }, body: { id: 'ORPHA:0000000', name: 'Unlisted', synonyms: ['u'] } })
    expect(r.code).toBe(200)
    expect(doc.items.map(i => i.name)).toEqual(['One', 'Two'])
    expect(doc.name).toBe('Unlisted')
  })

  it('saveDisease answers 500 when the database save fails', async () => {
    const item = list[0]
    spyOn(Diseases, 'findOne').and.returnValue(Promise.resolve(new Diseases({ createdBy: uid })))
    spyOn(Diseases.prototype, 'save').and.returnValue(Promise.reject(new Error('db')))
    spyOn(DiseasesHistory.prototype, 'save').and.returnValue(Promise.resolve())
    const r = await run(diseasesCtrl.saveDisease, { params: { userId }, body: { id: item.id, name: item.name } })
    expect(r.code).toBe(500)
  })

  it('searchDisease encrypts createdBy into userId and hides contact data', async () => {
    const createdBy = oid()
    const docs = [{ toObject: () => ({ name: 'Marfan', createdBy, validatorInfo: { contactEmail: 'a@b.c', acceptTerms: true, _id: 'v', web: 'w' } }) }]
    spyOn(Diseases, 'find').and.returnValue(query(docs))
    const r = await run(diseasesCtrl.searchDisease, { params: { id: 'marfan' } })
    expect(r.code).toBe(200)
    const d = r.body.diseases[0]
    expect(crypt.decrypt(d.userId)).toBe(createdBy.toString())
    expect(d.createdBy).toBeUndefined()
    expect(d.validatorInfo.contactEmail).toBeUndefined()
    expect(d.validatorInfo.web).toBe('w')
    expect(Diseases.find.calls.mostRecent().args[0].$or.length).toBe(2)
  })

  it('searchDisease: numeric search by ORPHA id, no results, errors and invalid terms', async () => {
    spyOn(Diseases, 'find').and.returnValue(query([]))
    expect((await run(diseasesCtrl.searchDisease, { params: { id: '558' } })).body.message).toBe('No matching diseases found')
    expect(Diseases.find.calls.mostRecent().args[0]).toEqual({ id: 'ORPHA:558' })
    Diseases.find.and.returnValue(query(new Error('db')))
    expect((await run(diseasesCtrl.searchDisease, { params: { id: 'x' } })).code).toBe(500)
    expect((await run(diseasesCtrl.searchDisease, { params: { id: 'a'.repeat(101) } })).code).toBe(400)
  })

  it('validatedDiseases lists the validated diseases', async () => {
    const createdBy = oid()
    spyOn(Diseases, 'find').and.returnValue(query([{ toObject: () => ({ name: 'M', createdBy, validatorInfo: { contactEmail: 'a', acceptTerms: true, _id: 'v' } }) }]))
    const r = await run(diseasesCtrl.validatedDiseases, {})
    expect(r.body.diseases.length).toBe(1)
  })
})

describe('user controller', () => {
  it('login creates the user and sends the access link when it does not exist', async () => {
    spyOn(User, 'getAuthenticated').and.callFake((email, cb) => cb(null, null, 0))
    spyOn(User.prototype, 'save').and.callFake(function () { return Promise.resolve(this) })
    spyOn(emailService, 'sendEmailLogin')
    const r = await run(userCtrl.login, { body: { email: 'New@Example.org' } })
    expect(r.code).toBe(200)
    expect(r.body.message).toBe('Check email')
    expect(emailService.sendEmailLogin).toHaveBeenCalled()
    expect(emailService.sendEmailLogin.calls.mostRecent().args[0]).toBe('new@example.org')
  })

  it('login renews the code of an existing user', async () => {
    spyOn(User, 'getAuthenticated').and.callFake((email, cb) => cb(null, { _id: '1' }))
    spyOn(User, 'findOne').and.returnValue(Promise.resolve({ _id: '1' }))
    spyOn(User, 'findByIdAndUpdate').and.returnValue(Promise.resolve({ email: 'a@b.co', confirmationCode: 'c' }))
    spyOn(emailService, 'sendEmailLogin')
    const r = await run(userCtrl.login, { body: { email: 'a@b.co' } })
    expect(r.body.message).toBe('Check email')
    expect(User.findByIdAndUpdate.calls.mostRecent().args[2]).toEqual({ returnDocument: 'after' })
    expect(emailService.sendEmailLogin).toHaveBeenCalledWith('a@b.co', 'c')
  })

  it('login answers 500 when the authentication query fails', async () => {
    spyOn(User, 'getAuthenticated').and.callFake((email, cb) => cb(new Error('db')))
    expect((await run(userCtrl.login, { body: { email: 'a@b.co' } })).code).toBe(500)
  })

  it('checkLogin returns a token for a recent code, "Link expired" for an old one and 500 for a wrong one', async () => {
    const user = new User({ email: 'a@b.co' })
    user.dateTimeLogin = new Date()
    spyOn(User, 'findOneAndUpdate').and.returnValue(Promise.resolve(user))
    const ok = await run(userCtrl.checkLogin, { body: { email: 'a@b.co', confirmationCode: 'c' } })
    expect(ok.body.message).toBe('You have successfully logged in')
    expect(ok.body.token).toBeTruthy()
    user.dateTimeLogin = new Date(Date.now() - 10 * 60 * 1000)
    expect((await run(userCtrl.checkLogin, { body: { email: 'a@b.co', confirmationCode: 'c' } })).body.message).toBe('Link expired')
    expect(User.findOneAndUpdate).toHaveBeenCalledWith({ email: 'a@b.co', confirmationCode: 'c' }, { $unset: { confirmationCode: 1 } })
    User.findOneAndUpdate.and.returnValue(Promise.resolve(null))
    expect((await run(userCtrl.checkLogin, { body: { email: 'a@b.co', confirmationCode: 'bad' } })).code).toBe(500)
  })

  it('getProfile / updateProfile read and write the validator profile', async () => {
    const uid = oid().toString()
    const params = { userId: crypt.encrypt(uid) }
    spyOn(Diseases, 'findOne').and.returnValue(Promise.resolve({ validatorInfo: { web: 'w' } }))
    expect((await run(userCtrl.getProfile, { params })).body.validatorInfo.web).toBe('w')
    spyOn(console, 'log')
    spyOn(Diseases, 'findOneAndUpdate').and.returnValue(Promise.resolve({}))
    expect((await run(userCtrl.updateProfile, { params, body: { web: 'x' } })).body.message).toBe('Profile updated ')
    Diseases.findOneAndUpdate.and.returnValue(Promise.resolve(null))
    spyOn(Diseases.prototype, 'save').and.callFake(function () { return Promise.resolve(this) })
    expect((await run(userCtrl.updateProfile, { params, body: { web: 'x' } })).body.message).toBe('Profile updated ')
    expect(Diseases.prototype.save).toHaveBeenCalled()
  })

  it('sendMsgValidator mails the contact of the validator', async () => {
    const params = { userId: crypt.encrypt(oid().toString()) }
    spyOn(Diseases, 'findOne').and.returnValue(Promise.resolve({ validatorInfo: { contactEmail: 'c@d.ef' } }))
    spyOn(emailService, 'sendMailValidator').and.returnValue(Promise.resolve('ok'))
    const r = await run(userCtrl.sendMsgValidator, { params, body: { email: 'a', subject: 's', message: 'm' } })
    expect(r.body.message).toBe('Email sent')
    expect(emailService.sendMailValidator).toHaveBeenCalledWith('a', 's', 'm', 'c@d.ef')
  })
})

describe('User.getAuthenticated (callback interface kept)', () => {
  const callAuth = (user, dbError) => new Promise((resolve) => {
    const q = { select: jasmine.createSpy('select').and.returnValue(dbError ? Promise.reject(dbError) : Promise.resolve(user)) }
    if (User.findOne.and) User.findOne.and.returnValue(q); else spyOn(User, 'findOne').and.returnValue(q)
    User.getAuthenticated('a@b.co', (err, u, reason) => resolve({ err, u, reason, q }))
  })

  it('NOT_FOUND, BLOCKED and database errors', async () => {
    expect((await callAuth(null)).reason).toBe(0)
    const blocked = new User({ email: 'a@b.co', blockedaccount: true })
    expect((await callAuth(blocked)).reason).toBe(4)
    expect((await callAuth(null, new Error('db'))).err.message).toBe('db')
  })

  it('selects only the fields it needs', async () => {
    const r = await callAuth(null)
    expect(r.q.select.calls.mostRecent().args[0]).toContain('loginAttempts')
  })

  it('a successful login stores lastLogin and returns the user', async () => {
    const user = new User({ email: 'a@b.co' })
    spyOn(user, 'updateOne').and.returnValue(Promise.resolve({}))
    const r = await callAuth(user)
    expect(r.err).toBeNull()
    expect(r.u).toBe(user)
    expect(user.updateOne.calls.mostRecent().args[0].$set.lastLogin).toBeDefined()
  })

  it('resets failed attempts after a successful login', async () => {
    const user = new User({ email: 'a@b.co', loginAttempts: 2 })
    spyOn(user, 'updateOne').and.returnValue(Promise.resolve({}))
    const r = await callAuth(user)
    expect(r.u).toBe(user)
    expect(user.updateOne.calls.mostRecent().args[0].$set.loginAttempts).toBe(0)
  })

  it('a locked account only counts the attempt and answers MAX_ATTEMPTS', async () => {
    const user = new User({ email: 'a@b.co', lockUntil: Date.now() + 60000, loginAttempts: 5 })
    spyOn(user, 'updateOne').and.returnValue(Promise.resolve({}))
    const r = await callAuth(user)
    expect(r.reason).toBe(2)
    expect(user.updateOne.calls.mostRecent().args[0].$inc.loginAttempts).toBe(1)
  })

  it('passes an update error to the callback', async () => {
    const user = new User({ email: 'a@b.co' })
    spyOn(user, 'updateOne').and.returnValue(Promise.reject(new Error('upd')))
    expect((await callAuth(user)).err.message).toBe('upd')
  })
})

describe('services/auth', () => {
  it('a token created for a user decodes back to its id (ObjectId compared with the decrypted string)', async () => {
    const user = new User({ email: 'a@b.co' })
    spyOn(User, 'findById').and.returnValue(Promise.resolve(user))
    const id = await auth.decodeToken(auth.createToken(user), ['User'])
    expect(id).toBe(user._id.toString())
  })

  it('rejects other roles and unknown users', async () => {
    const user = new User({ email: 'a@b.co' })
    const token = auth.createToken(user)
    await expectAsync(auth.decodeToken(token, ['Admin'])).toBeRejectedWith(jasmine.objectContaining({ status: 403 }))
    spyOn(User, 'findById').and.returnValue(Promise.resolve(null))
    await expectAsync(auth.decodeToken(token, ['User'])).toBeRejectedWith(jasmine.objectContaining({ status: 403, message: 'Hacker!' }))
    User.findById.and.returnValue(Promise.reject(new Error('db')))
    await expectAsync(auth.decodeToken(token, ['User'])).toBeRejectedWith(jasmine.objectContaining({ status: 403 }))
  })

  it('rejects a malformed token', async () => {
    await expectAsync(auth.decodeToken('not-a-token', ['User'])).toBeRejectedWith(jasmine.objectContaining({ status: 401 }))
  })
})
