FROM node:24-alpine
WORKDIR /app
COPY hosting/package.json hosting/package-lock.json ./hosting/
RUN npm ci --prefix hosting --omit=dev --ignore-scripts --no-audit --no-fund
COPY LICENSE _headers index.html faq.html style.css app.js providers.js passes.js orchestrator.js ./
COPY about.html tutorial.html article-example.html quality-profile.html learn.css tutorial.mjs footbridge-reading.mjs library-reading.mjs ./
COPY article-review.mjs article-view.mjs writer-review.mjs writer-view.mjs model-api.mjs ./
COPY hosting/*.mjs hosting/quota.sql ./hosting/
USER node
ENV PORT=8080
EXPOSE 8080
CMD ["node", "hosting/server.mjs"]
