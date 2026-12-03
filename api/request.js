import httpClient from './client'
import { routeAutomationRequest } from '../services/automation-request.js'
import { clearSessionStorage, isSessionExpiredCode } from '@/features/auth/session'
// #ifdef MP-WEIXIN
import { miniSessionSnapshot, isCurrentMiniSession, isPublicMiniApi, requireMiniSession, expireMiniSession } from '@/features/auth/mini-session'
// #endif

let authModalVisible = false

function getAuthHeaders(headers = {}) {
  const accessToken = uni.getStorageSync('access_token')
  return {
    ...headers,
    ...(accessToken ? { 'x-token': accessToken } : {})
  }
}

function handleAuthError() {
  if (authModalVisible) return
  authModalVisible = true

  uni.showModal({
    title: '提示',
    content: '登录状态已过期，请重新登录。',
    showCancel: false,
    complete() {
      clearSessionStorage()
      uni.reLaunch({ url: '/pages/login/index' })
      authModalVisible = false
    }
  })
}

/**
 * 统一业务请求入口。保持历史调用约定，直接返回后端响应体。
 */
async function rawApiRequest(url, data, method = 'GET', headers = {}) {
  // #ifdef MP-WEIXIN
  const session = miniSessionSnapshot()
  const publicApi = isPublicMiniApi(url)
  if (!publicApi && !requireMiniSession()) throw new Error('请先登录')
  // #endif
  let response
  try {
    response = await httpClient.request({
      url,
      data: data || {},
      method: method.toUpperCase(),
      header: getAuthHeaders(headers)
    })
  } catch (error) {
    // #ifdef MP-WEIXIN
    if (!publicApi && (isSessionExpiredCode(error?.statusCode) || isSessionExpiredCode(error?.data?.code))) expireMiniSession(session)
    // #endif
    throw error
  }
  // #ifdef MP-WEIXIN
  if (!publicApi && !isCurrentMiniSession(session)) throw new Error('登录状态已变更')
  // #endif
  const responseBody = response.data

  // 402/403 是业务或权限错误，只有 401 才能把用户送回登录页。
  if (isSessionExpiredCode(responseBody?.code)) {
    // #ifdef MP-WEIXIN
    if (!publicApi) expireMiniSession(session)
    // #endif
    // #ifndef MP-WEIXIN
    handleAuthError()
    // #endif
  }
  return responseBody
}

export function apiRequest(url, data, method = 'GET', headers = {}) {
  const server = String(uni.getStorageSync('serverAddress') || 'https://cloud.thingspanel.cn').replace(/\/+$/, '').replace(/\/api\/v1$/i, '')
  const token = uni.getStorageSync('access_token')
  const call = (path, body, verb) => {
    const active = String(uni.getStorageSync('serverAddress') || 'https://cloud.thingspanel.cn').replace(/\/+$/, '').replace(/\/api\/v1$/i, '')
    if (active !== server || token !== uni.getStorageSync('access_token')) throw new Error('登录状态已变更')
    return rawApiRequest(server + path, body, verb, headers)
  }
  const path = url.startsWith(server + '/') ? url.slice(server.length) : url
  if (/^\/api\/v1\/(scene|scene_automations|alarm\/config)(?:\/|$)/.test(path)) {
    return routeAutomationRequest(call, path, data || {}, method.toUpperCase())
  }
  return rawApiRequest(url, data, method, headers)
}

export default { apiRequest }
