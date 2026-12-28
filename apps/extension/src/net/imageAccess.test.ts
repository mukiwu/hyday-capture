import { describe, expect, it } from 'vitest'
import { isLocalUrl, loginDomains } from './imageAccess'

describe('isLocalUrl', () => {
  it.each([
    'http://127.0.0.1/a.png', 'http://2130706433/a.png', 'http://0x7f.1/a.png', 'http://0.0.0.0/', 'http://10.1.2.3:8080/a.png',
    'http://172.16.0.1/', 'http://172.31.255.1/', 'http://192.168.1.1/', 'http://169.254.169.254/', 'http://100.64.0.1/',
    'http://100.127.0.1/', 'http://localhost:3000/', 'http://localhost./', 'http://app.localhost/', 'http://nas.local/', 'http://nas/',
    'http://user:pw@192.168.1.1/', 'http://[::1]/', 'http://[::]/', 'http://[fe80::1]/', 'http://[fd00::1]/', 'http://[::ffff:127.0.0.1]/',
    'http://[2::1]/', 'http://localhost.localdomain/', 'http://wiki.corp/',
  ])('%s 是本機或區域網路', (url) => expect(isLocalUrl(new URL(url))).toBe(true))

  it.each([
    'https://example.com/a.png', 'http://8.8.8.8/', 'http://172.32.0.1/', 'http://100.128.0.1/', 'http://100.63.0.1/', 'http://192.169.1.1/',
    'https://10.example.com/', 'https://local.example.com/', 'https://localhost.example.com/', 'https://notlocal.com/',
    'https://example.com/192.168.1.1/', 'https://example.com/?u=http://127.0.0.1/', 'http://[2606:4700::1]/', 'http://[2001:db8::1]/',
  ])('%s 是公開網站', (url) => expect(isLocalUrl(new URL(url))).toBe(false))
})

describe('loginDomains', () => {
  const allowed = (image: string, page: string) => loginDomains(new URL(image), new URL(page)).length > 0

  it.each([
    ['https://img.example.co.uk/a.png', 'https://www.example.co.uk/post'],
    ['https://app.notion.com/image/a', 'https://app.notion.com/p/1'],
    ['https://file.notion.so/f/a.png', 'https://app.notion.com/p/1'],
    ['https://img.notionusercontent.com/a.png', 'https://www.notion.so/1'],
    ['http://192.168.1.5/a.png', 'http://192.168.1.5/wiki'],
  ])('%s 與 %s 是同一個網站', (image, page) => expect(allowed(image, page)).toBe(true))

  it.each([
    ['https://evilexample.com/a.png', 'https://example.com/'],
    ['https://example.com.evil.test/a.png', 'https://example.com/'],
    ['https://b.co.uk/a.png', 'https://a.co.uk/'],
    ['https://bob.github.io/a.png', 'https://alice.github.io/'],
    ['https://file.notion.so/a.png', 'https://evil.test/'],
    ['https://file.notion.so.evil.test/a.png', 'https://app.notion.com/'],
    ['http://192.168.1.6/a.png', 'http://192.168.1.5/wiki'],
    ['http://img.example.com/a.png', 'https://example.com/'],
  ])('%s 與 %s 不是同一個網站', (image, page) => expect(allowed(image, page)).toBe(false))
})
