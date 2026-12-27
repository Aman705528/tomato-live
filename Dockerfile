FROM node:24-bookworm-slim

WORKDIR /app

RUN apt-get update && apt-get install -y openssl \
    && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm install

COPY prisma ./prisma
RUN npx prisma generate

COPY tsconfig.json ./
COPY src ./src
COPY client ./client

RUN npm run build

USER node

EXPOSE 3000

CMD ["sh", "-c", "npm run migrate && npm start"]
