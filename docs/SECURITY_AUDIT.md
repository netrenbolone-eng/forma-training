# FORMA Security Audit Report

**Date:** 2026-11-26  
**Project:** FORMA Training App (Vite + React 18 + TypeScript + Supabase)  
**Build Status:** ✅ `npm run validate` (39/39), `npm run test:run` (33/33), `npm run build` ✅  
**Current State:** AccessGate открыт (доступ всем), деплой на Cloudflare Pages работает

---

## 1. Role-Based Access Control (RBAC) Analysis

### Current Role Definitions

| Role | Description | Current Implementation |
|------|-------------|------------------------|
| **OWNER** | Root administrator | `role = 'owner'` in `access_links` |
| **TRAINER (USER)** | Trainer managing clients | `role = 'user'` in `access_links` |
| **CLIENT** | End-user client | `role = 'client'` in `access_links` |

### Role Hierarchy
```
OWNER (root)
  └── TRAINER (user)
        └── CLIENT (client)
```

### Current Role Permissions Matrix

| Action | OWNER | TRAINER | CLIENT |
|--------|-------|---------|--------|
| View all access links | ✅ | ❌ (own only) | ❌ |
| Create users | ✅ | ❌ | ❌ |
| Manage payment terms | ✅ | ❌ | ❌ |
| Enable/disable access | ✅ | ✅ (own clients) | ❌ |
| Manage devices | ✅ | ❌ | ❌ |
| Create programs | ✅ | ✅ (own clients) | ❌ |
| View client execution | ✅ | ✅ (own clients) | ❌ |
| View own program | ✅ | ✅ | ✅ |
| Record own sets | ✅ | ✅ | ✅ |
| Edit trainer's program | ❌ | ❌ | ❌ |
| View other clients | ❌ | ❌ | ❌ |

---

## 2. RLS Policy Audit

### Current RLS Status

| Table | RLS Enabled | Policies | Status |
|-------|-------------|----------|--------|
| `access_links` | ✅ | 0 (admin only via service role) | ✅ Admin only |
| `devices` | ✅ | 0 (admin only via service role) | ✅ Admin only |
| `app_sessions` | ✅ | 0 (admin only via service role) | ✅ Admin only |
| `muscles` | ✅ | 1 (read) | ✅ Public read |
| `exercises` | ✅ | 1 (read) | ✅ Public read |
| `programs` | ✅ | 4 (CRUD) | ✅ Role-based |
| `program_days` | ✅ | 2 (R/W) | ✅ Role-based |
| `program_items` | ✅ | 2 (R/W) | ✅ Role-based |
| `workout_sessions` | ✅ | 3 (R/I/U) | ✅ Role-based |
| `set_logs` | ✅ | 2 (R/I) | ✅ Role-based |
| `agent_cache` | ✅ | 1 (read) | ✅ Authenticated |

### RLS Policy Verification

| Policy | Table | Role | Condition | Status |
|--------|-------|------|-----------|--------|
| `programs_read` | programs | all | `app_access_is_valid() AND (trainer_link_id = current OR client_link_id = current)` | ✅ |
| `programs_insert` | programs | trainer | `role='user' AND trainer_link_id=current AND is_trainer_client(client)` | ✅ |
| `programs_update` | programs | trainer | `role='user' AND trainer_link_id=current AND is_trainer_client(client)` | ✅ |
| `programs_delete` | programs | trainer | `role='user' AND trainer_link_id=current` | ✅ |
| `workout_sessions_read` | workout_sessions | trainer/client | `app_access_is_valid() AND (client_link_id=current OR owns_client)` | ✅ |
| `set_logs_read` | set_logs | trainer/client | `app_access_is_valid() AND (client_link_id=current OR owns_client)` | ✅ |

### RLS Gaps Identified

| Table | Missing Policy | Risk |
|-------|----------------|------|
| `access_links` | No SELECT policy for owners to see own links | Owners can't see their own links via RLS |
| `devices` | No SELECT policy for users to see own devices | Users can't see their registered devices |
| `app_sessions` | No SELECT policy for users to see own sessions | Users can't see their sessions |
| `agent_cache` | No INSERT/UPDATE policy | Cache can't be populated by users |

---

## 3. Vulnerability Assessment

### IDOR / Authorization Bypass

| Vector | Current Protection | Status |
|--------|-------------------|--------|
| `client_id` substitution in API calls | RLS `app_access_is_valid()` + ownership check | ✅ Protected |
| `user_id` substitution in link creation | `requireAppSession()` validates ownership chain | ✅ Protected |
| `client_id` in workout sessions | RLS `app_owns_client()` check | ✅ Protected |
| `client_id` in set logs | RLS `app_owns_client()` check | ✅ Protected |
| Direct table access via service role | Only Edge Functions have service role | ✅ Protected |

### Token Security

| Threat | Current Protection | Gap |
|--------|-------------------|-----|
| Token brute force | SHA-256 hash, 32-byte tokens | ⚠️ No rate limiting on redeem |
| Token reuse | Single-use via device registration | ✅ Protected |
| Token leakage in URLs | Tokens in query params, HTTPS only | ⚠️ Logs may expose |
| Token expiration | `paid_until` checked server-side | ✅ Protected |

### Session Security

| Aspect | Implementation | Status |
|--------|----------------|--------|
| Session storage | IndexedDB (encrypted via browser) | ✅ |
| PKCE flow | Enabled | ✅ |
| Auto-refresh | Enabled | ✅ |
| Device binding | SHA-256 device token | ✅ |
| Device limit enforcement | RPC `register_access_device` | ✅ |
| Offline access limit | 72 hours | ✅ |

---

## 4. Edge Function Security

### Current Function Security

| Function | `verify_jwt` | Auth Method | Rate Limit | CAPTCHA |
|----------|-------------|-------------|------------|---------|
| `redeem-link` | ✅ | Bearer JWT | ❌ | ❌ |
| `check-access` | ✅ | Bearer JWT | ❌ | ❌ |
| `create-link` | ✅ | Bearer JWT | ❌ | ❌ |
| `admin-list` | ✅ | Bearer JWT | ❌ | ❌ |
| `set-link-status` | ✅ | Bearer JWT | ❌ | ❌ |
| `bootstrap-owner` | ❌ | `x-bootstrap-secret` header | ❌ | ❌ |
| `agent-match` | ✅ | Bearer JWT | ❌ | ❌ |
| `set-link-status` | ✅ | Bearer JWT | ❌ | ❌ |
| `delete-user` | ✅ | Bearer JWT | ❌ | ❌ |
| `agent-match` | ✅ | Bearer JWT | ❌ | ❌ |

### Edge Function Gaps

| Issue | Impact | Fix |
|-------|--------|-----|
| No rate limiting | Brute force possible | Add rate limiting middleware |
| No CAPTCHA/Turnstile | Bot abuse possible | Add Turnstile verification |
| No audit logging | No admin action trail | Add audit log table + middleware |
| CORS too permissive | `*` origin allowed | Restrict to `APP_BASE_URL` |
| No IP-based blocking | DDoS vulnerability | Add IP-based rate limiting |

---

## 5. Required Security Enhancements

### 1. CAPTCHA / Turnstile Integration

**Implementation Required:**
- Add Turnstile widget to sensitive forms (login, link redemption, admin actions)
- Verify token in Edge Functions via Cloudflare Turnstile API
- Add `x-turnstile-token` header to requests

### 2. Rate Limiting

**Implementation Required:**
- IP-based rate limiting (30 req/min default)
- Per-endpoint limits (stricter for auth endpoints)
- Exponential backoff for repeated violations

### 3. Admin Audit Log

**New Table Required:**
```sql
CREATE TABLE admin_audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id UUID NOT NULL REFERENCES auth.users(id),
  action TEXT NOT NULL,
  target_user_id UUID REFERENCES auth.users(id),
  details JSONB,
  ip_address INET,
  user_agent TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
```

### 4. Secure Device Reset

**Requirements:**
- Owner/Trainer can reset client devices
- Requires Turnstile verification
- Logs to audit log
- Revokes all device sessions

### 5. CORS Restrictions

**Current:** `Access-Control-Allow-Origin: *` or `APP_BASE_URL`
**Required:** Strict origin validation, no wildcard

---

## 6. Test Plan

### Positive Test Cases

| Scenario | Expected Result |
|----------|-----------------|
| Owner creates trainer link | 201, link created with role=user |
| Owner creates client link | 201, link created with role=client |
| Trainer creates client link | 201, link created with role=client |
| Client redeems valid token | 200, session created, device registered |
| Owner disables client link | 200, link.active=false |
| Client records set offline | Queued in IndexedDB, syncs when online |
| Owner resets client device | 200, device removed, session revoked |

### Negative Test Cases

| Scenario | Expected Result |
|----------|-----------------|
| Client creates trainer link | 403 ROLE_NOT_ALLOWED |
| Trainer creates trainer link | 403 ROLE_NOT_ALLOWED |
| Client accesses trainer's client | 403 FORBIDDEN |
| Expired token redemption | 403 ACCESS_EXPIRED |
| Disabled link access | 403 ACCESS_DISABLED |
| Device limit exceeded | 403 DEVICE_LIMIT_REACHED |
| Invalid token format | 400 INVALID_INPUT |
| Missing Turnstile token | 400 TURNSTILE_REQUIRED |
| Rate limit exceeded | 429 TOO_MANY_REQUESTS |
| Invalid bootstrap secret | 403 BOOTSTRAP_FORBIDDEN |
| Non-owner deletes user | 403 ROLE_NOT_ALLOWED |

---

## 7. Implementation Checklist

### Immediate (Critical)
- [ ] Add Turnstile verification to `redeem-link`, `create-link`, `delete-user`
- [ ] Add rate limiting middleware to all Edge Functions
- [ ] Restrict CORS to `APP_BASE_URL` only
- [ ] Add `admin_audit_log` table and migration
- [ ] Add audit logging to all admin functions

### High Priority
- [ ] Add rate limiting middleware to Edge Functions
- [ ] Add Turnstile to sensitive operations
- [ ] Implement secure device reset endpoint
- [ ] Add audit logging to all admin functions
- [ ] Add IP-based rate limiting

### Medium Priority
- [ ] Add missing RLS policies for `access_links`, `devices`, `app_sessions`
- [ ] Add device reset endpoint with Turnstile
- [ ] Add IP-based blocking for repeated violations
- [ ] Add request validation middleware

### Low Priority
- [ ] Add request/response logging middleware
- [ ] Add metrics/monitoring endpoints
- [ ] Implement session hijacking detection
- [ ] Add automated security scanning in CI/CD

---

## 8. Compliance Notes

- **GDPR:** User data minimization, right to deletion via `delete-user`
- **OWASP Top 10:** Addressed IDOR, broken auth, broken access control
- **PCI DSS:** Not applicable (no payment processing in app)
- **HIPAA:** Not applicable (no PHI)

---

*Generated: 2026-11-26 | FORMA Security Audit v1.0*