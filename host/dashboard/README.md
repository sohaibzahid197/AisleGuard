# AisleGuard dashboard

Operator dashboard (React + TypeScript + Vite). It only displays data relayed from QNX by the
host backend and sends actions via `POST /api/action`; it never computes safety decisions.

```sh
npm install
npm run dev        # http://localhost:5173, proxies /api to http://127.0.0.1:7601
npm run build      # tsc --noEmit type check + vite build -> dist/
```

The backend serves `dist/` at http://127.0.0.1:7601/.

Licence: Apache-2.0.
