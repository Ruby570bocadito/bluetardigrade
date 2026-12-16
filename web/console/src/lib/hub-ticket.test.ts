import { describe, expect, test } from 'bun:test'
import { HUB_TICKET_TTL_S, mintHubTicket } from './hub-ticket'

describe('hub tickets', () => {
  test('the format the hub verifies: t1.<exp>.<nonce>.<hmac>', () => {
    // the same vector is checked by console-service/access.test.ts
    const now = (1_800_000_120 - HUB_TICKET_TTL_S) * 1000
    expect(mintHubTicket('hub-secret', now, 'fixed-nonce-01')).toBe('t1.1800000120.fixed-nonce-01.enQyTTA_i_fbQ_7DywnnOw8fk5qdnCtMEZ_o9VxAHMw')
  })

  test('a ticket never carries the secret and each one is different', () => {
    const a = mintHubTicket('hub-secret')
    const b = mintHubTicket('hub-secret')
    expect(a).not.toContain('hub-secret')
    expect(a).not.toBe(b)
    expect(a.split('.')).toHaveLength(4)
  })
})
