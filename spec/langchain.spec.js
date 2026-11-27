'use strict'

const http = require('http')
const old = require('./fixtures/prompt-langchain-0.0.167.json')
const langchain = require('../services/langchain')

// Fixture: what LangChain 0.0.167 (LLMChain + ChatPromptTemplate) rendered for the same templates.
describe('services/langchain (openai SDK instead of LangChain)', () => {
  it('renders the same prompt LangChain 0.0.167 rendered', () => {
    for (const [disease, messages] of Object.entries(old.rendered)) {
      const mine = langchain.buildMessages(disease)
      expect(mine.length).toBe(messages.length)
      mine.forEach((m, i) => {
        expect(m.role).toBe(messages[i].role === 'human' ? 'user' : messages[i].role)
        expect(m.content).toBe(messages[i].content)
      })
    }
  })

  it('keeps braces of the disease name literal and unescapes {{ }}', () => {
    const msgs = langchain.buildMessages("Duchenne's {muscular} dystrophy")
    expect(msgs[1].content).toContain("Duchenne's {muscular} dystrophy")
    expect(msgs[1].content).toContain('[{ "name": "PROM1" }')
    expect(msgs[1].content).not.toContain('{{')
  })

  describe('against a fake Azure OpenAI server', () => {
    let server, requests, reply

    beforeAll((done) => {
      requests = []
      server = http.createServer((req, res) => {
        let body = ''
        req.on('data', c => body += c)
        req.on('end', () => {
          requests.push({ method: req.method, url: req.url, headers: req.headers, body: body ? JSON.parse(body) : null })
          const r = reply(requests.length)
          res.writeHead(r.status, { 'content-type': 'application/json' })
          res.end(JSON.stringify(r.json))
        })
      }).listen(0, '127.0.0.1', () => {
        global.__fakeOpenAIUrl = 'http://127.0.0.1:' + server.address().port
        done()
      })
    })
    afterAll((done) => { server.close(done) })
    beforeEach(() => { requests.length = 0 })

    const completion = (content) => ({ status: 200, json: { id: 'x', object: 'chat.completion', created: 1, model: 'gpt-4o', choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }] } })

    it('calls the gpt-4o deployment with the same request shape and returns {text}', async () => {
      reply = () => completion('[{"name":"A"},{"name":"B"}]')
      const result = await langchain.generate_items_for_disease('Marfan syndrome')
      expect(requests.length).toBe(1)
      const r = requests[0]
      expect(r.method).toBe('POST')
      expect(r.url).toBe('/openai/deployments/gpt-4o/chat/completions?api-version=2024-02-15-preview')
      expect(r.headers['api-key']).toBe('test-key')
      expect(r.body.temperature).toBe(0)
      expect(r.body.messages).toEqual(langchain.buildMessages('Marfan syndrome'))
      expect(result.text).toBe('[{"name":"A"},{"name":"B"}]')
    })

    it('strips markdown code fences from the answer', async () => {
      reply = () => completion('```json\n[{"name":"A"}]\n```')
      const result = await langchain.generate_items_for_disease('X')
      expect(JSON.parse(result.text)).toEqual([{ name: 'A' }])
    })

    it('answers {status: 500} when the model does not return JSON', async () => {
      reply = () => completion('I cannot help with that')
      const result = await langchain.generate_items_for_disease('X')
      expect(result.status).toBe(500)
      expect(result.originalText).toBe('I cannot help with that')
    })

    it('answers {status: 500, msg} when the API fails (no retry on a 400)', async () => {
      reply = () => ({ status: 400, json: { error: { message: 'bad request' } } })
      const result = await langchain.generate_items_for_disease('X')
      expect(result.status).toBe(500)
      expect(result.msg).toBeDefined()
      expect(requests.length).toBe(1)
    })
  })
})
