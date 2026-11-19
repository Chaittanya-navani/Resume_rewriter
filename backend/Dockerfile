FROM node:22-bookworm-slim

ENV NODE_ENV=production

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
      libgl1 \
      libglib2.0-0 \
      libgomp1 \
      python3 \
      python3-venv \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt /app/requirements.txt
RUN python3 -m venv /opt/pdf2docx \
    && /opt/pdf2docx/bin/pip install --no-cache-dir -r /app/requirements.txt

ENV PDF_TO_DOCX_PYTHON=/opt/pdf2docx/bin/python
ENV PATH="/opt/pdf2docx/bin:${PATH}"

WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json backend/.npmrc ./
RUN npm ci --omit=dev

COPY backend/src ./src
COPY assets/default-template/Resume_Template.docx /app/assets/default-template/Resume_Template.docx

EXPOSE 5000
CMD ["npm", "start"]
