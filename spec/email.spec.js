'use strict'

const crypto = require('crypto')
const expected = require('./fixtures/mail-nodemailer-6.json')
const email = require('../services/email')

const md5 = (s) => crypto.createHash('md5').update((s || '').replace(/\s+/g, ' ')).digest('hex').slice(0, 10)

// Fixture: md5 of the html/text rendered by nodemailer 6 + nodemailer-express-handlebars 5 (previous stack)
// for the same data. Mail goes to a capturing transport; nothing is sent.
describe('services/email (nodemailer 10 + nodemailer-express-handlebars 7)', () => {
  const calls = {
    sendMailSupport: () => email.sendMailSupport('user@example.org', { description: 'DESC <b>x</b>' }),
    sendMailValidator: () => email.sendMailValidator('a@example.org', 'SUBJ', 'MSG body', 'contact@example.org'),
    sendMailDev: () => email.sendMailDev({ subject: 'DEV', data: { a: 1 } }),
    sendMailControlCall: () => email.sendMailControlCall({ k: 'v' }),
    sendEmailLogin: () => email.sendEmailLogin('user@example.org', 'KEY123'),
    sendMailShareDisease: () => email.sendMailShareDisease({ emails: ['x@example.org'], comments: 'COMM', disease: { name: 'Marfan', items: [{ name: 'I1' }, { name: 'I2' }], validatorInfo: { organization: 'ORG', contactEmail: 'o@example.org' } } })
  }

  for (const [name, fn] of Object.entries(calls)) {
    it(name + ' renders the same mail as before', async () => {
      const before = global.__mailCapture.length
      await fn()
      const mail = global.__mailCapture[before]
      expect(mail).toBeDefined()
      expect(mail.html.replace(/\s+/g, ' ').length).toBe(expected[name].len)
      expect(md5(mail.html)).toBe(expected[name].md5)
      expect(md5(mail.text)).toBe(expected[name].textMd5)
    })
  }
})
