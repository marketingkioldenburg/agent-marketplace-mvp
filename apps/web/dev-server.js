const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.WEB_PORT || 3000;
const baseDir = __dirname;

function contentType(filePath) {
  if (filePath.endsWith(".css")) return "text/css; charset=utf-8";
  if (filePath.endsWith(".js")) return "application/javascript; charset=utf-8";
  return "text/html; charset=utf-8";
}

const server = http.createServer((request, response) => {
  const requestedPath = request.url === "/" ? "/index.html" : request.url;
  const filePath = path.join(baseDir, requestedPath);

  fs.readFile(filePath, (error, data) => {
    if (error) {
      response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("Not found");
      return;
    }

    response.writeHead(200, { "Content-Type": contentType(filePath) });
    response.end(data);
  });
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`Agent Marketplace web demo listening on http://localhost:${PORT}`);
  });
}

module.exports = {
  server,
};
