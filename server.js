"use strict";

const http = require("http");
const fsp = require("fs/promises");
const path = require("path");
const { URL } = require("url");

const port = parseInt(process.env.PORT || "8501", 10);
const host = process.env.HOST || "0.0.0.0";
const baseDirectory = path.resolve(
    process.env.BASE_DIR || "/dify/SAP_APS-main/predictions"
);
const corsOrigin = process.env.CORS_ORIGIN || "*";
const apiKey = process.env.API_KEY || "";
const apiKeyHeader = (process.env.API_KEY_HEADER || "x-api-key").toLowerCase();
const allowHeaders = "Content-Type, " + apiKeyHeader;
const allowedFiles = new Set(
    (process.env.ALLOWED_FILES || "material_tpt_latest.csv,order_tpt_latest.csv,material_tpt_latest_summary.json")
        .split(",")
        .map(function (fileName) { return fileName.trim(); })
        .filter(Boolean)
);

const mediaTypes = {
    ".csv": "text/csv; charset=utf-8",
    ".json": "application/json; charset=utf-8"
};

function writeJson(response, statusCode, payload) {
    const body = JSON.stringify(payload);
    response.writeHead(statusCode, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Length": Buffer.byteLength(body),
        "Access-Control-Allow-Origin": corsOrigin,
        "Access-Control-Allow-Methods": "GET,OPTIONS",
        "Access-Control-Allow-Headers": allowHeaders
    });
    response.end(body);
}

function writeText(response, statusCode, contentType, body) {
    response.writeHead(statusCode, {
        "Content-Type": contentType,
        "Content-Length": Buffer.byteLength(body),
        "Access-Control-Allow-Origin": corsOrigin,
        "Access-Control-Allow-Methods": "GET,OPTIONS",
        "Access-Control-Allow-Headers": allowHeaders
    });
    response.end(body);
}

function writeError(response, statusCode, code, message) {
    writeJson(response, statusCode, {
        error: {
            code: code,
            message: message,
            requestId: Date.now().toString(36)
        }
    });
}

function isAuthorized(request) {
    if (!apiKey) {
        return true;
    }

    return request.headers[apiKeyHeader] === apiKey;
}

function validateFilename(fileName) {
    if (!fileName) {
        return "Filename is required.";
    }

    if (fileName !== fileName.trim()) {
        return "Filename contains invalid whitespace.";
    }

    if (fileName.indexOf("/") >= 0 || fileName.indexOf("\\") >= 0) {
        return "Path separators are not allowed.";
    }

    if (fileName.indexOf("..") >= 0 || fileName.indexOf(":") >= 0) {
        return "Path traversal markers are not allowed.";
    }

    if (!/^[A-Za-z0-9._-]+$/.test(fileName)) {
        return "Filename contains unsupported characters.";
    }

    return null;
}

function resolveSafePath(fileName) {
    const candidatePath = path.resolve(baseDirectory, fileName);
    const relativePath = path.relative(baseDirectory, candidatePath);

    if (relativePath.startsWith("..") || path.isAbsolute(relativePath)) {
        return null;
    }

    return candidatePath;
}

async function handleHealth(response) {
    let baseDirectoryConfigured = false;
    try {
        const stat = await fsp.stat(baseDirectory);
        baseDirectoryConfigured = stat.isDirectory();
    } catch (error) {
        baseDirectoryConfigured = false;
    }

    writeJson(response, 200, {
        status: "UP",
        service: "aps-remote-file-api",
        serverTime: new Date().toISOString(),
        baseDirectoryConfigured: baseDirectoryConfigured
    });
}

async function handleFileList(response) {
    try {
        const items = [];
        for (const fileName of allowedFiles) {
            const filePath = resolveSafePath(fileName);
            if (!filePath) {
                continue;
            }

            try {
                const stat = await fsp.stat(filePath);
                if (!stat.isFile()) {
                    continue;
                }

                items.push({
                    name: fileName,
                    size: stat.size,
                    lastModified: stat.mtime.toISOString(),
                    contentType: mediaTypes[path.extname(fileName).toLowerCase()] || "application/octet-stream"
                });
            } catch (error) {
                if (error && error.code !== "ENOENT") {
                    throw error;
                }
            }
        }

        writeJson(response, 200, { items: items });
    } catch (error) {
        writeError(response, 500, "INTERNAL_ERROR", "Failed to enumerate files.");
    }
}

async function handleFileContent(response, fileName) {
    const validationError = validateFilename(fileName);
    if (validationError) {
        writeError(response, 400, "INVALID_FILENAME", validationError);
        return;
    }

    if (!allowedFiles.has(fileName)) {
        writeError(response, 403, "FILE_NOT_ALLOWED", "The requested file is not allowed.");
        return;
    }

    const filePath = resolveSafePath(fileName);
    if (!filePath) {
        writeError(response, 400, "INVALID_FILENAME", "The requested file path is invalid.");
        return;
    }

    const extension = path.extname(fileName).toLowerCase();
    const contentType = mediaTypes[extension];
    if (!contentType) {
        writeError(response, 403, "FILE_NOT_ALLOWED", "The requested file type is not allowed.");
        return;
    }

    try {
        const stat = await fsp.stat(filePath);
        if (!stat.isFile()) {
            writeError(response, 404, "FILE_NOT_FOUND", "The requested file does not exist.");
            return;
        }

        const data = await fsp.readFile(filePath, "utf8");
        writeText(response, 200, contentType, data);
    } catch (error) {
        if (error && error.code === "ENOENT") {
            writeError(response, 404, "FILE_NOT_FOUND", "The requested file does not exist.");
            return;
        }

        writeError(response, 500, "INTERNAL_ERROR", "Failed to read the requested file.");
    }
}

const server = http.createServer(async function (request, response) {
    try {
        if (request.method === "OPTIONS") {
            response.writeHead(204, {
                "Access-Control-Allow-Origin": corsOrigin,
                "Access-Control-Allow-Methods": "GET,OPTIONS",
                "Access-Control-Allow-Headers": allowHeaders
            });
            response.end();
            return;
        }

        if (request.method !== "GET") {
            writeError(response, 405, "METHOD_NOT_ALLOWED", "Only GET is supported.");
            return;
        }

        const requestUrl = new URL(request.url, "http://localhost");
        const pathname = requestUrl.pathname;

        if (pathname === "/health") {
            await handleHealth(response);
            return;
        }

        if (pathname === "/api/files") {
            if (!isAuthorized(request)) {
                writeError(response, 401, "UNAUTHORIZED", "Missing or invalid API key.");
                return;
            }

            await handleFileList(response);
            return;
        }

        if (pathname.indexOf("/api/files/") === 0) {
            if (!isAuthorized(request)) {
                writeError(response, 401, "UNAUTHORIZED", "Missing or invalid API key.");
                return;
            }

            let fileName = "";
            try {
                fileName = decodeURIComponent(pathname.substring("/api/files/".length));
            } catch (error) {
                writeError(response, 400, "INVALID_FILENAME", "The requested filename is malformed.");
                return;
            }

            await handleFileContent(response, fileName);
            return;
        }

        writeError(response, 404, "NOT_FOUND", "The requested endpoint does not exist.");
    } catch (error) {
        writeError(response, 500, "INTERNAL_ERROR", "Request processing failed.");
    }
});

server.listen(port, host, function () {
    console.log("APS remote file API listening on http://" + host + ":" + port);
    console.log("Base directory: " + baseDirectory);
    console.log("Allowed files: " + Array.from(allowedFiles).join(", "));
});
