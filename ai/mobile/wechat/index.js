const { request } = require('./client')
let pending = false

Page({
  data: {
    nearbyOpen: false, distances: ['500 米', '1 公里', '3 公里', '5 公里'], range: 1,
    results: [], ranking: '', mapError: '', busy: false, custom: false, waiting: false, connection: null,
    notice: '', bases: [], selected: 0, model: '', choices: '', recent: '', preference: '',
    answer: null, reset: 0
  },
  onLoad() {
    this.alive = true
    this.reload()
  },
  onUnload() { this.alive = false },
  async run(action) {
    if (pending) return
    pending = true
    this.setData({ busy: true, notice: '' })
    try { await action() }
    catch (e) {
      if (this.alive) this.setData({ notice: e.message, ...(e.status === 401 ? { connection: null, answer: null } : {}) })
    } finally {
      pending = false
      if (this.alive) this.setData({ busy: false })
    }
  },
  reload() {
    return this.run(async () => {
      const reply = await request('status', {})
      if (this.alive) this.setData({ bases: reply.bases, connection: reply.connection, selected: 0 })
    })
  },
  switchMode(e) {
    if (pending) return
    this.setData({ custom: e.currentTarget.dataset.mode === 'custom', notice: '', waiting: false })
  },
  update(e) {
    const field = e.currentTarget.dataset.field
    if (['choices', 'recent', 'preference', 'model'].includes(field))
      this.setData({ [field]: e.detail.value, answer: null })
  },
  choose(e) {
    this.setData({ selected: Number(e.detail.value), model: '', reset: this.data.reset + 1 })
  },
  authorize() {
    return this.run(async () => {
      const result = await request('start', { model: this.data.model.trim() || 'openrouter/free' })
      if (!/^https:\/\/openrouter\.ai\/auth\?/.test(result.url)) throw new Error('授权地址无效。')
      if (!this.alive) return
      this.setData({ waiting: true })
      wx.setClipboardData({
        data: result.url,
        fail: () => { if (this.alive) this.setData({ waiting: false, notice: '复制失败，请重试。' }) }
      })
    })
  },
  connect(e) {
    if (pending) return
    const input = e.detail.value
    const custom = this.data.custom
    const data = custom ? {
      base: this.data.bases[this.data.selected], model: this.data.model.trim(), key: (input.key || '').trim()
    } : { code: (input.code || '').trim() }
    if (!(data.key || data.code)) return this.setData({ notice: "请输入密钥或授权码。" })
    // Recreate the secret field. Neither raw credential is placed in Page.data or storage.
    this.setData({ reset: this.data.reset + 1 })
    return this.run(async () => {
      try {
        const result = await request(custom ? 'connect' : 'finish', data)
        if (this.alive) this.setData({ connection: result.connection, waiting: false, model: '' })
      } catch (err) {
        if (!custom && this.alive) this.setData({ waiting: false })
        throw err
      }
    })
  },
  toggleNearby() {
    if (pending) return
    this.clearMap()
    this.setData({ nearbyOpen: !this.data.nearbyOpen })
  },
  clearMap() {
    this.places = []
    this.setData({ results: [], ranking: '', mapError: '' })
  },
  changeRadius(e) {
    this.clearMap()
    this.setData({ range: Number(e.detail.value) })
  },
  search(e) {
    const { key, budget, keyword } = e.detail.value
    this.clearMap()
    if (!key.trim()) return this.setData({ mapError: '请填写高德 Web 服务 Key。' })
    return this.run(async () => {
      const { nearby } = require('./places')
      const location = await new Promise(resolve => wx.getLocation({
        type: 'gcj02', success: resolve, fail: () => resolve(null)
      }))
      if (!this.alive) return
      if (!location) {
        this.setData({ mapError: '定位失败，请确认微信和小程序的定位权限。' })
        return
      }
      const get = (url, data) => new Promise((resolve, reject) => wx.request({
        url, data, method: 'GET', timeout: 15000, success: r => resolve(r.data), fail: reject
      }))
      this.places = await nearby({
        lng: location.longitude, lat: location.latitude, gcj: true, key: key.trim(),
        radius: [500, 1000, 3000, 5000][this.data.range],
        keyword: keyword.trim(), budget: budget.trim() ? Number(budget) : null
      }, get)
      this.places.forEach((place, i) => { place.placeKey = i })
      if (this.alive) this.setData({ results: this.places.slice(0, 3),
        ranking: this.places.length ? '按评分和距离推荐 · 点击查看地图' : '未找到匹配餐厅，请扩大范围或取消预算上限。' })
    })
  },
  rerank() {
    const { preference, recent } = this.data
    return this.run(async () => {
      const { ids } = await request('recommend', { restaurants: this.places, preference, recent })
      if (this.alive) this.setData({ results: ids.map(id => this.places[id - 1]), ranking: '个人 AI 推荐 · 点击查看地图' })
    })
  },
  navigate(e) {
    const p = this.data.results[e.currentTarget.dataset.index]
    if (p) wx.openLocation({ latitude: p.lat, longitude: p.lng, name: p.name, address: p.address,
      fail: () => wx.showToast({ icon: 'none', title: '无法打开地图' }) })
  },
  example() {
    this.setData({ choices: '白切鸡饭 24 元\n牛肉面 22 元\n番茄鸡蛋饭 18 元', answer: null })
  },
  useHistory() {
    const history = wx.getStorageSync('food_history')
    const names = (Array.isArray(history) ? history : []).map(item => {
      if (typeof item === 'string') return item
      return item && (item.dish || item.foodName || item.name)
    }).filter(s => typeof s === 'string' && s.length <= 70).slice(0, 5)
    if (!names.length) return this.setData({ notice: '没有可用的菜名，请手动填写。' })
    this.setData({ recent: names.join('、').slice(0, 240), notice: '请检查菜名后再发送。', answer: null })
  },
  recommend() {
    const { choices, recent, preference } = this.data
    this.setData({ answer: null })
    return this.run(async () => {
      const answer = await request('recommend', {
        choices: choices.split(/\r?\n/).map(s => s.trim()).filter(Boolean), recent, preference
      })
      if (this.alive) this.setData({ answer })
    })
  },
  disconnect() {
    return this.run(async () => {
      try { await request('disconnect', {}) }
      finally {
        if (this.alive) { this.clearMap(); this.setData({ nearbyOpen: false }) }
        if (this.alive) this.setData({ connection: null, answer: null, choices: '', recent: '',
          preference: '', model: '', waiting: false, notice: '已清除本机连接。' })
      }
    })
  }
})
