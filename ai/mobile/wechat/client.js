const { createService, Problem } = require('./service')
const sha256 = require('./vendor/sha256')
const extraBases = require('./endpoints')

function base64url(buffer) {
  return wx.arrayBufferToBase64(buffer).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function post(url, data, key) {
  return new Promise((resolve, reject) => {
    const header = { 'content-type': 'application/json' }
    if (key) header.Authorization = 'Bearer ' + key
    wx.request({
      url, method: 'POST', header, data, timeout: 40000, enableHttp2: false,
      success(res) {
        if (res.statusCode === 200 && res.data && typeof res.data === 'object') {
          resolve(res.data)
          return
        }
        const messages = { 401: '请检查个人密钥。', 402: '个人账户余额不足。',
          403: '账号没有访问权限。', 404: '模型或地址无效。', 429: '个人额度已用尽或请求过快。' }
        reject(new Problem(502, messages[res.statusCode] || '服务商未接受请求，请确认模型和凭证。'))
      },
      fail() { reject(new Problem(502, '连接失败，请检查网络和小程序的 request 合法域名。')) }
    })
  })
}

// The shared service uses synchronous randomness. Reserve independent 32-byte draws
// using the Mini Program asynchronous CSPRNG before any operation that creates a session.
let draws = []
function prepare() {
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error('无法获取安全随机数，请升级微信。'))
    if (!wx.getRandomValues) return fail()
    wx.getRandomValues({
      length: 96, fail,
      success({ randomValues }) {
        if (!randomValues || randomValues.byteLength !== 96) return fail()
        draws = [0, 32, 64].map(i => base64url(randomValues.slice(i, i + 32)))
        resolve()
      }
    })
  })
}
const service = createService({
  mobile: true, post, extraBases,
  random() {
    if (!draws.length) throw new Error('请重试连接。')
    return draws.pop()
  },
  sha256: text => base64url(sha256.arrayBuffer(text))
})
let token, timer
function keep(id, ms) {
  token = id
  clearTimeout(timer)
  timer = setTimeout(() => service.prune(), ms + 1)
}
async function request(route, data) {
  try {
    switch (route) {
      case 'status': return service.status(token)
      case 'start': {
        await prepare()
        const pending = service.begin(token, data)
        keep(pending.id, 600000)
        return { url: pending.url }
      }
      case 'connect':
      case 'finish': {
        await prepare()
        const id = route === 'connect' ? await service.connect(token, data) : await service.finish(token, data)
        keep(id, 3600000)
        return service.status(token)
      }
      case 'recommend': return await service.recommend(token, data)
      case 'disconnect':
        service.disconnect(token)
        token = undefined
        clearTimeout(timer)
        return
      default: throw new Error('请求无效。')
    }
  } finally { draws = [] }
}
module.exports = { request }
