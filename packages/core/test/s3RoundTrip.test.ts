import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { sha256hex, signRequest } from '../src/storage/sigv4'
import { s3Sink } from '../src/storage/s3'

/**
 * A round trip against a real S3 server: the bucket has to take our signed request, give the file back, and refuse
 * a request whose signature is wrong.
 *
 * The server is not part of the test run: point the test at one with
 *
 *   FERMENTED_YOGURT_S3_ENDPOINT=http://127.0.0.1:9000
 *   FERMENTED_YOGURT_S3_BUCKET=fermented-yogurt
 *   FERMENTED_YOGURT_S3_KEY=the-access-key
 *   FERMENTED_YOGURT_S3_SECRET=the-secret-key
 *
 * Without those the test is skipped, so the usual run stays quick.
 */
const endpoint = process.env.FERMENTED_YOGURT_S3_ENDPOINT
const bucket = process.env.FERMENTED_YOGURT_S3_BUCKET ?? 'fermented-yogurt'
const accessKey = process.env.FERMENTED_YOGURT_S3_KEY ?? ''
const secretKey = process.env.FERMENTED_YOGURT_S3_SECRET ?? ''

describe.skipIf(!endpoint)('a real S3 server', () => {
  const site = () => s3Sink({ endpoint: endpoint as string, region: 'us-east-1', bucket, accessKey, secretKey })

  it('takes the bucket, and gives the file back', async () => {
    // the bucket itself: the server may already have it
    const created = await fetch(`${endpoint}/${bucket}`, {
      method: 'PUT',
      headers: signRequest({
        method: 'PUT',
        path: `/${bucket}`,
        query: '',
        headers: { host: new URL(endpoint as string).host },
        payloadHash: sha256hex(''),
        region: 'us-east-1',
        service: 's3',
        accessKey,
        secretKey,
      }).headers,
    })
    expect([200, 409]).toContain(created.status)

    const bytes = new TextEncoder().encode('{"format":1}')
    await site().put('fermented-yogurt/meetings/m1/notes.json', { bytes }, { contentType: 'application/json' })

    expect(new TextDecoder().decode(await site().get('fermented-yogurt/meetings/m1/notes.json'))).toBe('{"format":1}')
    expect(await site().head('fermented-yogurt/meetings/m1/notes.json')).toEqual({ size: 12 })
    expect(await site().list('fermented-yogurt/meetings')).toEqual(['fermented-yogurt/meetings/m1/notes.json'])

    await site().remove('fermented-yogurt/meetings/m1/notes.json')
    expect(await site().head('fermented-yogurt/meetings/m1/notes.json')).toBeNull()
  })

  it('refuses a request whose signature is wrong', async () => {
    // the same request, signed with the wrong secret: the server has to say no
    const signed = signRequest({
      method: 'PUT',
      path: `/${bucket}/fermented-yogurt/meetings/m2/notes.json`,
      query: '',
      headers: { host: new URL(endpoint as string).host },
      payloadHash: sha256hex('{}'),
      region: 'us-east-1',
      service: 's3',
      accessKey,
      secretKey: 'the-wrong-secret',
    })
    const answer = await fetch(`${endpoint}/${bucket}/fermented-yogurt/meetings/m2/notes.json`, {
      method: 'PUT',
      headers: { ...signed.headers, 'x-amz-content-sha256': createHash('sha256').update('{}').digest('hex') },
      body: '{}',
    })
    expect(answer.status).toBe(403)
    expect(await answer.text()).toMatch(/SignatureDoesNotMatch|signature/i)
  })
})
