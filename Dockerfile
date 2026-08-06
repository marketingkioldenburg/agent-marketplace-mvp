FROM node:20-alpine
WORKDIR /app
COPY package.json package-lock.json* ./
COPY apps ./apps
COPY packages ./packages
COPY scripts ./scripts
COPY docs ./docs
RUN npm install --omit=dev
ENV PORT=4000
EXPOSE 4000
CMD ["node", "apps/api/src/server.js"]
