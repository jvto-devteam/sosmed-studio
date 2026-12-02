# Deploying

Live at https://sosmed.jvto.me

    host      31.97.223.43
    path      /var/www/sosmed-studio
    port      4180 (nginx proxies to it; nothing else on the box uses it)
    process   pm2, name `sosmed-studio`
    node      20.20.2 from nvm — the system node is 18 and Next 16 needs >=20.9

## Update

    rsync -az --delete \
      --exclude node_modules --exclude .next --exclude .git --exclude '.env*' \
      ./ root@31.97.223.43:/var/www/sosmed-studio/

    ssh root@31.97.223.43 'export NVM_DIR=/root/.nvm; . $NVM_DIR/nvm.sh; nvm use 20.20.2
      cd /var/www/sosmed-studio && npm ci --no-audit --no-fund && npm run build
      pm2 restart sosmed-studio'

`.env` on the server is excluded from the rsync on purpose — it holds the
production secrets and is not in git.

Keep that exclude as `'.env*'`. Narrowing it to `.env.local` looks harmless,
because that is the name the file has locally, but the server's copy is named
`.env`: `--delete` then removes it, and the app comes back up with no Composio
key, no GitHub token and no password, answering 401 to everything. It has
happened once. If it happens again, rebuild the file from a local `.env.local`
with `CREW_PORTAL_URL` pointed at production, `chmod 600` it, and restart.

## Two things that will bite

`PORT` belongs in ecosystem.config.js, not `.env`. `next start` reads the port
from the process environment, not from the dotenv files it loads for the app,
so a PORT in `.env` is ignored and the server binds 3000 — already taken on
this box, and the app crash-loops with EADDRINUSE.

The nginx vhost sets `client_max_body_size 12M`. Photo uploads pass through
this server to crew-portal, and nginx's 1MB default would reject them with a
bare 413 that says nothing about size.

## TLS

Let's Encrypt via certbot's nginx plugin, renewing on its own timer. The domain
is proxied through Cloudflare and the HTTP-01 challenge still passed, because
Cloudflare forwards `/.well-known/acme-challenge/` to the origin.
