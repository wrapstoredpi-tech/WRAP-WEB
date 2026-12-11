import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

function apiDevPlugin() {
  return {
    name: 'api-dev-server',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = req.url?.split('?')[0];
        if (
          url === '/api/razorpay/create-order' ||
          url === '/api/razorpay/verify-payment' ||
          url === '/api/razorpay/refund' ||
          url === '/api/webhooks/razorpay' ||
          url === '/api/orders/lookup' ||
          url === '/api/admin/orders' ||
          url === '/api/admin/staff' ||
          url === '/api/admin/coupons' ||
          url === '/api/coupons/validate'
        ) {
          try {
            const parsedUrl = new URL(req.url, 'http://localhost');
            req.query = Object.fromEntries(parsedUrl.searchParams.entries());
            const chunks = [];
            for await (const chunk of req) {
              chunks.push(chunk);
            }
            const rawBody = Buffer.concat(chunks).toString('utf-8');
            try {
              req.body = rawBody ? JSON.parse(rawBody) : {};
            } catch {
              req.body = rawBody;
            }
            req.rawBody = rawBody;

            // Mock Vercel response helper methods
            res.status = (code) => {
              res.statusCode = code;
              return res;
            };
            res.json = (data) => {
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify(data));
              return res;
            };

            let handler;
            if (url === '/api/razorpay/create-order') {
              const mod = await import('./api/razorpay/create-order.js');
              handler = mod.default;
            } else if (url === '/api/razorpay/verify-payment') {
              const mod = await import('./api/razorpay/verify-payment.js');
              handler = mod.default;
            } else if (url === '/api/razorpay/refund') {
              const mod = await import('./api/razorpay/refund.js');
              handler = mod.default;
            } else if (url === '/api/webhooks/razorpay') {
              const mod = await import('./api/webhooks/razorpay.js');
              handler = mod.default;
            } else if (url === '/api/orders/lookup') {
              const mod = await import('./api/orders/lookup.js');
              handler = mod.default;
            } else if (url === '/api/admin/orders') {
              const mod = await import('./api/admin/orders.js');
              handler = mod.default;
            } else if (url === '/api/admin/staff') {
              const mod = await import('./api/admin/staff.js');
              handler = mod.default;
            } else if (url === '/api/admin/coupons') {
              const mod = await import('./api/admin/coupons.js');
              handler = mod.default;
            } else if (url === '/api/coupons/validate') {
              const mod = await import('./api/coupons/validate.js');
              handler = mod.default;
            }

            if (handler) {
              await handler(req, res);
              return;
            }
          } catch (err) {
            console.error('[API Dev Server Error]', err);
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: err.message || 'Internal server error' }));
            return;
          }
        }
        next();
      });
    },
  };
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // Load environment variables so server-side process.env has Razorpay credentials during dev
  const env = loadEnv(mode, process.cwd(), '');
  Object.assign(process.env, env);

  return {
    plugins: [react(), apiDevPlugin()],
    server: {
      port: 5173,
      host: true,
    },
  };
})


