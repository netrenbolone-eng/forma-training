# Supabase Setup for FORMA (Google Cloud Shell)

This guide covers setting up Supabase for the FORMA project in Google Cloud Shell environment.

## Prerequisites

- Google Cloud Shell access
- Supabase project created at https://supabase.com
- Cloudflare Pages project connected to GitHub repo

---

## 1. Supabase Project Settings

### Get Project Credentials
1. Go to Supabase Dashboard → Project Settings → API
2. Copy:
   - **Project URL** (e.g., `https://namvdiqsraqnupgvnoyt.supabase.co`)
   - **anon public** key (Publishable key)
   - **service_role** secret key (Admin key - keep secret!)

### Database Setup
Run migrations in Supabase SQL Editor:
```bash
# In Cloud Shell
cd forma-training
cat supabase/migrations/202611250001_forma_schema.sql | \
  psql "postgresql://postgres:[PASSWORD]@db.namvdiqsraqnupgvnoyt.supabase.co:5432/postgres"
```

Or use Supabase Dashboard → SQL Editor → New Query → paste migration SQL.

### Seed Data
```bash
cat supabase/seed.sql | \
  psql "postgresql://postgres:[PASSWORD]@db.namvdiqsraqnupgvnoyt.supabase.co:5432/postgres"
```

---

## 2. Frontend Environment Variables (Cloudflare Pages)

In Cloudflare Dashboard → Pages → `forma-training` → Settings → Environment Variables:

| Variable | Value | Type |
|----------|-------|------|
| `VITE_SUPABASE_URL` | `https://namvdiqsraqnupgvnoyt.supabase.co` | **Build** |
| `VITE_SUPABASE_ANON_KEY` | `sb_publishable_...` (anon key) | **Build** |

**Important:** These are **build-time** variables, available via `import.meta.env` in Vite.

---

## 3. Edge Function Secrets (Supabase Dashboard)

Go to Supabase Dashboard → Edge Functions → Settings → Secrets:

| Secret Name | Value | Notes |
|-------------|-------|-------|
| `SERVICE_ROLE_KEY` | `eyJhbGciOiJIUzI1NiIs...` (service_role key) | **Required** for adminClient() |
| `SUPABASE_URL` | `https://namvdiqsraqnupgvnoyt.supabase.co` | **Required** for adminClient() |
| `APP_BASE_URL` | `https://forma-training.netrenbolone.workers.dev` | Used for link generation |
| `OWNER_BOOTSTRAP_SECRET` | `your-long-random-secret-here` | For bootstrap-owner function |
| `AGENT_PROVIDER` | `gemini` or `groq` | Optional, for LLM agent |
| `GEMINI_API_KEY` | `your-gemini-key` | If using Gemini |
| `GEMINI_MODEL` | `gemini-1.5-flash` | If using Gemini |
| `GROQ_API_KEY` | `your-groq-key` | If using Groq |
| `GROQ_MODEL` | `llama-3.1-70b-versatile` | If using Groq |

**Important:** Do **NOT** prefix secrets with `SUPABASE_` — Supabase reserves that prefix.

---

## 4. Supabase Auth Configuration

### URL Configuration
Dashboard → Authentication → URL Configuration:
- **Site URL**: `https://forma-training.netrenbolone.workers.dev`
- **Redirect URLs**: `https://forma-training.netrenbolone.workers.dev`

### Email Templates (Optional)
Customize in Authentication → Email Templates:
- Confirm signup
- Magic Link
- Reset Password

---

## 5. Bootstrap First Owner

After all secrets are set, run bootstrap to create first owner:

```bash
curl -X POST 'https://namvdiqsraqnupgvnoyt.supabase.co/functions/v1/bootstrap-owner' \
  -H 'x-bootstrap-secret: YOUR_OWNER_BOOTSTRAP_SECRET'
```

Response:
```json
{
  "url": "https://forma-training.netrenbolone.workers.dev/?token=xxx&type=owner",
  "note": "Save this link securely."
}
```

Open the returned URL in browser while logged in as the owner email (e.g., `Netrenbolone@gmail.com`). This activates owner role and redirects to `/admin`.

---

## 5. Verify Setup

### Test Frontend Build
```bash
cd forma-training
npm run build
# Should complete without errors
```

### Test Edge Functions
```bash
# Test check-access (requires auth)
curl -X POST 'https://namvdiqsraqnupgvnoyt.supabase.co/functions/v1/check-access' \
  -H 'Authorization: Bearer YOUR_ACCESS_TOKEN' \
  -H 'Content-Type: application/json'

# Test bootstrap-owner
curl -X POST 'https://namvdiqsraqnupgvnoyt.supabase.co/functions/v1/bootstrap-owner' \
  -H 'x-bootstrap-secret: YOUR_OWNER_BOOTSTRAP_SECRET'
```

### Test Frontend Access Flow
1. Open `https://forma-training.netrenbolone.workers.dev/?token=TOKEN&type=owner`
2. Should redirect to `/admin` if token valid and owner role
3. Open `https://forma-training.netrenbolone.workers.dev/?token=TOKEN&type=j`
4. Should redirect to `/` with user/client role

---

## 6. Verify JWT Settings

In `supabase/config.toml`:
```toml
[functions.redeem-link]
verify_jwt = true

[functions.check-access]
verify_jwt = true

[functions.create-link]
verify_jwt = true

[functions.admin-list]
verify_jwt = true

[functions.set-link-status]
verify_jwt = true

[functions.agent-match]
verify_jwt = true

[functions.bootstrap-owner]
verify_jwt = false
```

`verify_jwt = true` ensures the function validates the Supabase JWT from the `Authorization: Bearer <token>` header.

---

## 7. Security Checklist

- [ ] `VITE_SUPABASE_ANON_KEY` is **publishable** (safe in client)
- [ ] `SERVICE_ROLE_KEY` is **only in Edge Function secrets**, never in frontend
- [ ] `SUPABASE_SECRET_KEYS` JSON used in adminClient with fallback to `SERVICE_ROLE_KEY`
- [ ] `OWNER_BOOTSTRAP_SECRET` only used in `x-bootstrap-secret` header
- [ ] CORS restricted to `APP_BASE_URL` in Edge Functions
- [ ] `verify_jwt = true` on all protected functions
- [ ] `bootstrap-owner` has `verify_jwt = false` and uses `x-bootstrap-secret`
- [ ] RLS enabled on all tables with proper policies
- [ ] `app_access_is_valid()` validates owner chain and `paid_until`

---

## 8. Offline & Session Security

- **Session storage**: IndexedDB (`forma-local`) with custom storage adapter
- **Session persistence**: `persistSession: true`, `autoRefreshToken: true`
- **PKCE flow**: Enabled (`flowType: 'pkce'`)
- **Offline access**: Max 72 hours (checked in `checkCurrentAccess`)
- **Device token**: Generated once, stored in IndexedDB (`device-token`)
- **Device registration**: Atomic via `register_access_device` RPC with `device_limit`

---

## 8. Local Development (Cloud Shell)

```bash
# Start local dev server
cd forma-training
npm run dev
# Opens at http://localhost:5173

# Run tests
npm run test:run

# Validate project
npm run validate

# Build for production
npm run build
```

### Local Environment Variables
Create `.env.local`:
```env
VITE_SUPABASE_URL=https://namvdiqsraqnupgvnoyt.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-key
```

---

## 9. Troubleshooting

| Issue | Solution |
|-------|----------|
| `supabaseConfigured` is false | Check `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in Cloudflare Pages build env |
| Edge Function 500 "secrets not configured" | Add `SERVICE_ROLE_KEY` and `SUPABASE_URL` to Edge Function secrets |
| `bootstrap-owner` 403 | Check `OWNER_BOOTSTRAP_SECRET` matches `x-bootstrap-secret` header |
| `/j/token` 404 | Check `_redirects` or middleware serves `/index.html` for SPA routes |
| CORS error | Ensure `APP_BASE_URL` secret matches your domain exactly |
| `verify_jwt` fails | Ensure client sends `Authorization: Bearer <access_token>` header |

---

## 9. Production Deployment

1. Push to `main` branch → Cloudflare Pages auto-deploys
2. Verify build succeeds in Cloudflare Pages dashboard
3. Test all flows on production URL
4. Monitor Edge Function logs in Supabase Dashboard → Edge Functions → Logs

---

## Quick Reference: Required Secrets Summary

| Location | Variable | Source |
|----------|----------|--------|
| Cloudflare Pages (Build) | `VITE_SUPABASE_URL` | Supabase Project Settings → API |
| Cloudflare Pages (Build) | `VITE_SUPABASE_ANON_KEY` | Supabase Project Settings → API (anon public) |
| Supabase Edge Functions | `SERVICE_ROLE_KEY` | Supabase Project Settings → API (service_role) |
| Supabase Edge Functions | `SUPABASE_URL` | Same as VITE_SUPABASE_URL |
| Supabase Edge Functions | `APP_BASE_URL` | Your Cloudflare Pages URL |
| Supabase Edge Functions | `OWNER_BOOTSTRAP_SECRET` | Generate: `openssl rand -hex 32` |
| Supabase Edge Functions | `AGENT_PROVIDER` | `gemini` or `groq` (optional) |
| Supabase Edge Functions | `GEMINI_API_KEY` | Google AI Studio (if using Gemini) |
| Supabase Edge Functions | `GROQ_API_KEY` | Groq Console (if using Groq) |

---

*Generated for FORMA project. Keep this document updated with any configuration changes.*