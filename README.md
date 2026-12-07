# Salon SaaS (MERN) – multi-shop appointment manager

## Run locally
1. Install Node 18+ and MongoDB (or a free MongoDB Atlas URI).
2. Server:  cd server && cp .env.example .env && npm i && npm start   (port 5000)
3. Client:  cd client && npm i && npm run dev                          (port 5173)
4. Open http://localhost:5173
   - Super admin login: values of SUPER_EMAIL / SUPER_PASS in server/.env
   - Create a shop in the Super admin screen, give the shop owner the email + password.

## Deploy (single server)
cd client && npm i && npm run build  -> server serves client/dist automatically.
Host on Render/Railway + MongoDB Atlas. Each shop's data is separated by shop id.

## Shop booking link
Customers can book at  /book/<shop-slug>  (shown in the owner's Settings).

## Free deploy (Render + MongoDB Atlas)
See render.yaml. Set MONGO_URI, SUPER_EMAIL, SUPER_PASS in Render. Health check: /api/health
