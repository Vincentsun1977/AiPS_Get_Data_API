"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { mkdtemp, writeFile, rm } = require("node:fs/promises");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

function getFreePort() {
    return new Promise(function (resolve, reject) {
        const server = http.createServer();
        server.listen(0, "127.0.0.1", function () {
            const address = server.address();
            const port = address && typeof address === "object" ? address.port : 0;
            server.close(function () {
                resolve(port);
            });
        });
        server.on("error", reject);
    });
}

async function waitForServer(baseUrl, timeoutMs) {
    const start = Date.now();

    while (Date.now() - start < timeoutMs) {
        try {
            const response = await fetch(baseUrl + "/health");
            if (response.ok) {
                return;
            }
        } catch (error) {
            // Keep polling until server is ready.
        }

        await new Promise(function (resolve) {
            setTimeout(resolve, 100);
        });
    }

    throw new Error("Server did not become ready in time.");
}

function requestRaw(pathname, port, headers) {
    return new Promise(function (resolve, reject) {
        const req = http.request(
            {
                hostname: "127.0.0.1",
                port: port,
                path: pathname,
                method: "GET",
                headers: headers || {}
            },
            function (res) {
                const chunks = [];
                res.on("data", function (chunk) {
                    chunks.push(chunk);
                });
                res.on("end", function () {
                    resolve({
                        statusCode: res.statusCode,
                        body: Buffer.concat(chunks).toString("utf8")
                    });
                });
            }
        );
        req.on("error", reject);
        req.end();
    });
}

test("API endpoints smoke tests", async function (t) {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "aps-remote-file-api-"));
    const port = await getFreePort();
    const baseUrl = "http://127.0.0.1:" + port;

    await writeFile(path.join(tempDir, "material_tpt_latest.csv"), "id,value\n1,ok\n", "utf8");
    await writeFile(path.join(tempDir, "material_tpt_latest_summary.json"), JSON.stringify({ status: "ok" }), "utf8");

    const child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
        env: {
            ...process.env,
            PORT: String(port),
            HOST: "127.0.0.1",
            BASE_DIR: tempDir,
            ALLOWED_FILES: "material_tpt_latest.csv,material_tpt_latest_summary.json,missing.csv",
            API_KEY: "test-key"
        },
        stdio: ["ignore", "pipe", "pipe"]
    });

    const logs = [];
    child.stdout.on("data", function (chunk) {
        logs.push(chunk.toString("utf8"));
    });
    child.stderr.on("data", function (chunk) {
        logs.push(chunk.toString("utf8"));
    });

    t.after(async function () {
        if (!child.killed) {
            child.kill();
            await new Promise(function (resolve) {
                child.once("exit", resolve);
            });
        }

        await rm(tempDir, { recursive: true, force: true });
    });

    await waitForServer(baseUrl, 5000).catch(function (error) {
        throw new Error(error.message + "\nServer logs:\n" + logs.join(""));
    });

    const healthResponse = await fetch(baseUrl + "/health");
    assert.equal(healthResponse.status, 200);
    const health = await healthResponse.json();
    assert.equal(health.status, "UP");
    assert.equal(health.baseDirectoryConfigured, true);

    const unauthorizedListResponse = await fetch(baseUrl + "/api/files");
    assert.equal(unauthorizedListResponse.status, 401);

    const listResponse = await fetch(baseUrl + "/api/files", {
        headers: {
            "x-api-key": "test-key"
        }
    });
    assert.equal(listResponse.status, 200);
    const listPayload = await listResponse.json();
    assert.equal(Array.isArray(listPayload.items), true);
    assert.equal(listPayload.items.length, 2);
    assert.deepEqual(
        listPayload.items.map(function (item) { return item.name; }).sort(),
        ["material_tpt_latest.csv", "material_tpt_latest_summary.json"]
    );

    const csvResponse = await fetch(baseUrl + "/api/files/material_tpt_latest.csv", {
        headers: {
            "x-api-key": "test-key"
        }
    });
    assert.equal(csvResponse.status, 200);
    const csvText = await csvResponse.text();
    assert.match(csvText, /id,value/);

    const forbiddenResponse = await fetch(baseUrl + "/api/files/order_tpt_latest.csv", {
        headers: {
            "x-api-key": "test-key"
        }
    });
    assert.equal(forbiddenResponse.status, 403);
    const forbiddenPayload = await forbiddenResponse.json();
    assert.equal(forbiddenPayload.error.code, "FILE_NOT_ALLOWED");

    const methodResponse = await fetch(baseUrl + "/health", { method: "POST" });
    assert.equal(methodResponse.status, 405);

    const malformed = await requestRaw("/api/files/%E0%A4%A", port);
    assert.equal(malformed.statusCode, 401);

    const malformedAuthorized = await requestRaw("/api/files/%E0%A4%A", port, {
        "x-api-key": "test-key"
    });

    assert.equal(malformedAuthorized.statusCode, 400);
    const malformedPayload = JSON.parse(malformedAuthorized.body);
    assert.equal(malformedPayload.error.code, "INVALID_FILENAME");
});
