FROM node:24-alpine
WORKDIR /app
COPY LICENSE _headers index.html faq.html style.css app.js providers.js passes.js orchestrator.js ./
COPY article-review.mjs article-view.mjs writer-review.mjs writer-view.mjs model-api.mjs ./
COPY hosting/server.mjs hosting/sponsored-review.mjs ./hosting/
USER node
ENV PORT=8080
EXPOSE 8080
CMD ["node", "hosting/server.mjs"]
