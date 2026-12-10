FROM node:24-alpine
WORKDIR /app
COPY hosting/package.json hosting/package-lock.json ./hosting/
COPY article-input/package.json article-input/package-lock.json ./article-input/
RUN npm ci --prefix hosting --omit=dev --ignore-scripts --no-audit --no-fund
RUN npm ci --prefix article-input --omit=dev --ignore-scripts --no-audit --no-fund
COPY LICENSE _headers index.html faq.html style.css app.js providers.js editorial-rubric.json editorial-report.mjs ./
COPY estimate.html involvement.mjs involvement-view.mjs about.html tutorial.html article-example.html quality-profile.html learn.css tutorial.mjs footbridge-reading.mjs library-reading.mjs ./
COPY article-review.mjs article-edits.mjs article-view.mjs writer-review.mjs writer-view.mjs game-listings.mjs model-api.mjs article-coverage.mjs material-view.mjs ./
COPY reporting-intake.mjs reporting-sources.mjs draft-links.mjs ./
COPY developers.html compare.html compare.css compare.mjs comparison-core.mjs compare-transfer.mjs review-contract.mjs draft-intake.mjs page-capture.mjs ./
COPY evaluation/ ./evaluation/
COPY saved-view.html saved-reviews.mjs saved-review.css ./
COPY provenance.html provenance.mjs provenance-view.mjs ./
COPY hosting/provenance-file.py ./hosting/
COPY article-input/*.mjs ./article-input/
COPY hosting/*.mjs hosting/quota.sql ./hosting/
COPY hosting/schema/ ./hosting/schema/
COPY publisher-sources/schema/ ./publisher-sources/schema/
USER node
ENV PORT=8080
EXPOSE 8080
CMD ["node", "hosting/server.mjs"]
