/**
 * File management tests
 * Tests file listing, downloading, deletion, and renaming operations
 */

// Disable batch cleanup for tests
process.env.DISABLE_BATCH_CLEANUP = 'true';
process.env.ALLOW_INSECURE_NO_PIN = 'true';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('fs').promises;
const path = require('path');
const os = require('os');

// Import the app
const { app, initialize, config } = require('../src/app');

let server;
let baseUrl;
let testFilePath;

before(async () => {
  // Initialize app
  await initialize();
  
  // Create a test file
  testFilePath = path.join(config.uploadDir, 'test-file.txt');
  await fs.writeFile(testFilePath, 'Test content');
  
  // Start server on random port
  server = http.createServer(app);
  await new Promise((resolve) => {
    server.listen(0, () => {
      const { port } = server.address();
      baseUrl = `http://localhost:${port}`;
      resolve();
    });
  });
});

after(async () => {
  // Close server
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  
  // Clean up test files
  try {
    const testFiles = await fs.readdir(config.uploadDir);
    for (const file of testFiles) {
      if (file !== '.metadata') {
        const filePath = path.join(config.uploadDir, file);
        const stat = await fs.stat(filePath);
        if (stat.isFile()) {
          await fs.unlink(filePath);
        }
      }
    }
  } catch (err) {
    // Ignore cleanup errors
  }
});

/**
 * Helper function to make HTTP requests
 */
async function makeRequest(options, body = null) {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => {
        data += chunk;
      });
      res.on('end', () => {
        try {
          const parsed = data ? JSON.parse(data) : {};
          resolve({ status: res.statusCode, data: parsed, headers: res.headers });
        } catch {
          resolve({ status: res.statusCode, data, headers: res.headers });
        }
      });
    });
    
    req.on('error', reject);
    
    if (body) {
      req.write(JSON.stringify(body));
    }
    
    req.end();
  });
}

describe('File Management API Tests', () => {
  describe('GET /api/files', () => {
    it('should list all files', async () => {
      const response = await makeRequest({
        host: 'localhost',
        port: server.address().port,
        path: '/api/files',
        method: 'GET',
      });
      
      assert.strictEqual(response.status, 200);
      assert.ok(Array.isArray(response.data.items));
      assert.ok(response.data.totalFiles >= 0);
    });
  });
  
  describe('GET /api/files/info/*', () => {
    it('should return file info for existing file', async () => {
      const response = await makeRequest({
        host: 'localhost',
        port: server.address().port,
        path: '/api/files/info/test-file.txt',
        method: 'GET',
      });
      
      assert.strictEqual(response.status, 200);
      assert.strictEqual(response.data.filename, 'test-file.txt');
      assert.ok(response.data.size >= 0);
    });
    
    it('should return 404 for non-existent file', async () => {
      const response = await makeRequest({
        host: 'localhost',
        port: server.address().port,
        path: '/api/files/info/nonexistent.txt',
        method: 'GET',
      });
      
      assert.strictEqual(response.status, 404);
    });
    
    it('should prevent path traversal attacks', async () => {
      const response = await makeRequest({
        host: 'localhost',
        port: server.address().port,
        path: '/api/files/info/../../../etc/passwd',
        method: 'GET',
      });
      
      assert.strictEqual(response.status, 403);
    });
  });
  
  describe('GET /api/files/download/*', () => {
    it('should download existing file', async () => {
      const response = await makeRequest({
        host: 'localhost',
        port: server.address().port,
        path: '/api/files/download/test-file.txt',
        method: 'GET',
      });
      
      assert.strictEqual(response.status, 200);
      assert.ok(response.headers['content-disposition']);
      assert.strictEqual(response.headers['content-type'], 'application/octet-stream');
      assert.strictEqual(response.headers['content-length'], '12');
      assert.strictEqual(response.headers['accept-ranges'], 'bytes');
      assert.strictEqual(response.data, 'Test content');
    });

    it('should gzip static assets but never downloads', async () => {
      const port = server.address().port;
      const headers = { 'Accept-Encoding': 'gzip' };
      const css = await makeRequest({ host: 'localhost', port, path: '/styles.css', headers });
      assert.strictEqual(css.status, 200);
      assert.strictEqual(css.headers['content-encoding'], 'gzip');

      const textPath = path.join(config.uploadDir, 'compressible.txt');
      await fs.writeFile(textPath, 'lorem ipsum '.repeat(2000));
      try {
        const download = await makeRequest({
          host: 'localhost',
          port,
          path: '/api/files/download/compressible.txt',
          headers,
        });
        assert.strictEqual(download.status, 200);
        assert.strictEqual(download.headers['content-encoding'], undefined);
        assert.strictEqual(download.headers['content-length'], '24000');
      } finally {
        await fs.rm(textPath, { force: true });
      }
    });

    it('should serve byte ranges so downloads can resume', async () => {
      const port = server.address().port;
      const partial = await makeRequest({
        host: 'localhost',
        port,
        path: '/api/files/download/test-file.txt',
        method: 'GET',
        headers: { Range: 'bytes=5-' },
      });
      assert.strictEqual(partial.status, 206);
      assert.strictEqual(partial.headers['content-range'], 'bytes 5-11/12');
      assert.strictEqual(partial.data, 'content');

      const unsatisfiable = await makeRequest({
        host: 'localhost',
        port,
        path: '/api/files/download/test-file.txt',
        method: 'GET',
        headers: { Range: 'bytes=50-60' },
      });
      assert.strictEqual(unsatisfiable.status, 416);
      assert.strictEqual(unsatisfiable.headers['content-range'], 'bytes */12');
      assert.strictEqual(unsatisfiable.headers['content-disposition'], undefined);
      assert.match(unsatisfiable.headers['content-type'], /application\/json/);
    });

    it('should return 404 for non-existent file', async () => {
      const response = await makeRequest({
        host: 'localhost',
        port: server.address().port,
        path: '/api/files/download/nonexistent.txt',
        method: 'GET',
      });
      
      assert.strictEqual(response.status, 404);
    });
    
    it('should prevent path traversal in download', async () => {
      const response = await makeRequest({
        host: 'localhost',
        port: server.address().port,
        path: '/api/files/download/../../../etc/passwd',
        method: 'GET',
      });
      
      assert.strictEqual(response.status, 403);
    });
  });
  
  describe('DELETE /api/files/*', () => {
    it('should delete existing file', async () => {
      // Create a file to delete
      const deleteTestPath = path.join(config.uploadDir, 'delete-test.txt');
      await fs.writeFile(deleteTestPath, 'To be deleted');
      
      const response = await makeRequest({
        host: 'localhost',
        port: server.address().port,
        path: '/api/files/delete-test.txt',
        method: 'DELETE',
      });
      
      assert.strictEqual(response.status, 200);
      
      // Verify file is deleted
      try {
        await fs.access(deleteTestPath);
        assert.fail('File should have been deleted');
      } catch (err) {
        assert.strictEqual(err.code, 'ENOENT');
      }
    });
    
    it('should return 404 for non-existent file', async () => {
      const response = await makeRequest({
        host: 'localhost',
        port: server.address().port,
        path: '/api/files/nonexistent.txt',
        method: 'DELETE',
      });
      
      assert.strictEqual(response.status, 404);
    });
    
    it('should prevent path traversal in deletion', async () => {
      const response = await makeRequest({
        host: 'localhost',
        port: server.address().port,
        path: '/api/files/../../../etc/passwd',
        method: 'DELETE',
      });
      
      assert.strictEqual(response.status, 403);
    });
  });
  
  describe('PUT /api/files/rename/*', () => {
    it('should rename existing file', async () => {
      // Create a file to rename
      const renameTestPath = path.join(config.uploadDir, 'rename-test.txt');
      await fs.writeFile(renameTestPath, 'To be renamed');
      
      const response = await makeRequest({
        host: 'localhost',
        port: server.address().port,
        path: '/api/files/rename/rename-test.txt',
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
      }, {
        newName: 'renamed-file.txt',
      });
      
      assert.strictEqual(response.status, 200);
      
      // Verify new file exists
      const newPath = path.join(config.uploadDir, 'renamed-file.txt');
      await fs.access(newPath);
      
      // Clean up
      await fs.unlink(newPath);
    });
    
    it('should reject empty new name', async () => {
      const response = await makeRequest({
        host: 'localhost',
        port: server.address().port,
        path: '/api/files/rename/test-file.txt',
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
      }, {
        newName: '',
      });
      
      assert.strictEqual(response.status, 400);
    });
    
    it('should prevent path traversal in rename', async () => {
      const response = await makeRequest({
        host: 'localhost',
        port: server.address().port,
        path: '/api/files/rename/../../../etc/passwd',
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
      }, {
        newName: 'hacked.txt',
      });
      
      assert.strictEqual(response.status, 403);
    });
  });
  describe('Express 5 wildcard handling', () => {
    it('should download files in nested folders with encoded names', async () => {
      const nestedDir = path.join(config.uploadDir, 'Nested Folder');
      await fs.mkdir(nestedDir, { recursive: true });
      await fs.writeFile(path.join(nestedDir, 'my file.txt'), 'nested');

      const response = await makeRequest({
        host: 'localhost',
        port: server.address().port,
        path: '/api/files/download/Nested%20Folder/my%20file.txt',
        method: 'GET',
      });

      assert.strictEqual(response.status, 200);
      assert.strictEqual(response.data, 'nested');
      await fs.rm(nestedDir, { recursive: true, force: true });
    });

    it('should block traversal hidden in encoded slashes', async () => {
      const response = await makeRequest({
        host: 'localhost',
        port: server.address().port,
        path: '/api/files/download/..%2F..%2F..%2Fetc%2Fpasswd',
        method: 'GET',
      });

      assert.strictEqual(response.status, 403);
    });

    it('should reject rename requests without a body', async () => {
      const response = await makeRequest({
        host: 'localhost',
        port: server.address().port,
        path: '/api/files/rename/test-file.txt',
        method: 'PUT',
      });

      assert.strictEqual(response.status, 400);
    });
  });

  describe('Symlink escapes', () => {
    it('should reject download, delete, and rename of a symlink pointing outside', async () => {
      const outside = path.join(os.tmpdir(), `dumbdrop-outside-${Date.now()}.txt`);
      const linkName = `escape-link-${Date.now()}.txt`;
      const linkPath = path.join(config.uploadDir, linkName);
      await fs.writeFile(outside, 'secret');
      await fs.symlink(outside, linkPath);

      try {
        const paths = [
          { method: 'GET', path: `/api/files/download/${linkName}` },
          { method: 'GET', path: `/api/files/info/${linkName}` },
          { method: 'DELETE', path: `/api/files/${linkName}` },
        ];
        for (const spec of paths) {
          const response = await makeRequest({
            host: 'localhost',
            port: server.address().port,
            path: spec.path,
            method: spec.method,
          });
          assert.strictEqual(response.status, 403, spec.path);
        }

        const rename = await makeRequest({
          host: 'localhost',
          port: server.address().port,
          path: `/api/files/rename/${linkName}`,
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
        }, { newName: 'renamed-escape.txt' });
        assert.strictEqual(rename.status, 403);
        await fs.access(outside);
      } finally {
        await fs.unlink(linkPath).catch(() => {});
        await fs.unlink(outside).catch(() => {});
      }
    });

    it('should reject a file reached through a symlinked directory', async () => {
      const outsideDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dumbdrop-out-'));
      const linkName = `escape-dir-${Date.now()}`;
      const linkPath = path.join(config.uploadDir, linkName);
      await fs.writeFile(path.join(outsideDir, 'secret.txt'), 'secret');
      await fs.symlink(outsideDir, linkPath);

      try {
        const response = await makeRequest({
          host: 'localhost',
          port: server.address().port,
          path: `/api/files/download/${linkName}/secret.txt`,
          method: 'GET',
        });
        assert.strictEqual(response.status, 403);
        const stillThere = await fs.readFile(path.join(outsideDir, 'secret.txt'), 'utf8');
        assert.strictEqual(stillThere, 'secret');
      } finally {
        await fs.unlink(linkPath).catch(() => {});
        await fs.rm(outsideDir, { recursive: true, force: true });
      }
    });
  });
});

