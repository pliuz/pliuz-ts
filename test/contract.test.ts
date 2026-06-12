/**
 * Contract tests — verify SDK types stay aligned with api-spec/openapi.yaml.
 *
 * Strategy: parse the YAML at test time, walk components.schemas, and assert
 * that every property name listed in the spec is also present in the SDK's
 * compile-time-erased TS interfaces. Since TS types vanish at runtime, we
 * encode the SDK's understanding as a sample object whose KEY set matches
 * the interface's structure. Mismatch → spec drift detected.
 */

import { readFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { parse as parseYaml } from 'yaml'
import { describe, expect, it } from 'vitest'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

// Monorepo: pliuz/api-spec/openapi.yaml (2 dirs arriba). Mirror publico
// (pliuz-ts): copia vendoreada en la raiz del repo (1 dir arriba). Si no
// existe en ninguno, el suite FALLA en vez de pasar en falso.
const SPEC_CANDIDATES = [
  resolve(__dirname, '..', '..', 'api-spec', 'openapi.yaml'), // monorepo
  resolve(__dirname, '..', 'api-spec', 'openapi.yaml'), // mirror
]
const SPEC_PATH = SPEC_CANDIDATES.find((p) => existsSync(p)) ?? SPEC_CANDIDATES[0]!

interface SchemaShape {
  type?: string
  properties?: Record<string, unknown>
  required?: string[]
  enum?: string[]
}

interface OpenAPISpec {
  openapi: string
  components: {
    securitySchemes: Record<string, { type: string; in: string; name: string }>
    schemas: Record<string, SchemaShape>
  }
  paths: Record<string, unknown>
}

function loadSpec(): OpenAPISpec | null {
  if (!existsSync(SPEC_PATH)) return null
  return parseYaml(readFileSync(SPEC_PATH, 'utf-8')) as OpenAPISpec
}

const spec = loadSpec()

/**
 * For each schema, list the property names we believe the TS interface
 * declares. This is the SDK-side "shape commitment". Drift → test fails.
 *
 * Add new schemas here as they're added to the OpenAPI spec.
 */
const SDK_INTERFACE_FIELDS: Record<string, string[]> = {
  Originator: ['type', 'id'],
  CreateApprovalInput: [
    'tool_name',
    'tool_args',
    'context_messages',
    'originator',
    'session_id',
    'client_metadata',
    'idempotency_key',
  ],
  CreateApprovalResponse: [
    'id',
    'status',
    'expires_at',
    'matched_policy_id',
    'is_replay',
    'message',
  ],
  ApprovalRequest: [
    'id',
    'tenant_id',
    'agent_id',
    'tool_id',
    'tool_name',
    'tool_args',
    'final_args',
    'context_messages',
    'originator',
    'session_id',
    'client_metadata',
    'idempotency_key',
    'status',
    'matched_policy_id',
    'approver_user_id',
    'decision_reason',
    'expires_at',
    'decided_at',
    'execution_status',
    'execution_reported_at',
    'created_at',
  ],
  ExecutionInput: ['status', 'error', 'latency_ms', 'target_response_excerpt'],
  ExecutionResult: ['approval_id', 'execution_status', 'reported_at', 'event_seq'],
}

describe('OpenAPI contract', () => {
  it('spec file is loadable', () => {
    expect(spec).not.toBeNull()
  })

  it('spec is OpenAPI 3.1', () => {
    expect(spec?.openapi).toMatch(/^3\.1/)
  })

  it('declares X-Pliuz-Api-Key auth scheme', () => {
    const scheme = spec!.components.securitySchemes.ApiKeyAuth
    expect(scheme).toBeDefined()
    expect(scheme.in).toBe('header')
    expect(scheme.name).toBe('X-Pliuz-Api-Key')
  })

  it('exposes the three SDK-facing paths', () => {
    expect(spec!.paths['/api/v1/approvals']).toBeDefined()
    expect(spec!.paths['/api/v1/approvals/{id}']).toBeDefined()
    expect(spec!.paths['/api/v1/approvals/{id}/execution']).toBeDefined()
  })
})

describe('SDK ↔ spec field parity', () => {
  for (const [schemaName, sdkFields] of Object.entries(SDK_INTERFACE_FIELDS)) {
    it(`${schemaName}: SDK declares every spec-listed field`, () => {
      const schema = spec!.components.schemas[schemaName]
      expect(schema, `spec missing schema ${schemaName}`).toBeDefined()
      const specFields = Object.keys(schema!.properties ?? {})
      const missing = specFields.filter((f) => !sdkFields.includes(f))
      expect(missing, `SDK missing ${schemaName} fields: ${missing.join(', ')}`).toEqual([])
    })
  }
})

describe('Enum parity', () => {
  it('ApprovalRequestStatus matches { pending, approved, rejected, expired }', () => {
    const e = spec!.components.schemas.ApprovalRequestStatus!.enum
    expect(new Set(e)).toEqual(new Set(['pending', 'approved', 'rejected', 'expired']))
  })

  it('ExecutionInput.status matches { success, error }', () => {
    const status = (
      spec!.components.schemas.ExecutionInput!.properties as Record<string, { enum?: string[] }>
    ).status
    expect(new Set(status!.enum)).toEqual(new Set(['success', 'error']))
  })

  it('Originator.type matches { user, cron, system }', () => {
    const type = (
      spec!.components.schemas.Originator!.properties as Record<string, { enum?: string[] }>
    ).type
    expect(new Set(type!.enum)).toEqual(new Set(['user', 'cron', 'system']))
  })
})
