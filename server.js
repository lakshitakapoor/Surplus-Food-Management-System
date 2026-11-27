
const http = require("http");     
const fs = require("fs");         
const path = require("path");     
const crypto = require("crypto"); 
const mysql = require("mysql2/promise"); 

const PORT = 3000;

const dbConfig = {
  host: "localhost",
  user: "root",
  password: "root",            
  database: "surplus_food_db"
};

const PUBLIC_FOLDER = path.join(__dirname, "public");

// Direct connection to MySQL
const db = mysql.createPool(dbConfig);

const sessions = {};

function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise(function (resolve) {
    let text = "";
    req.on("data", function (chunk) {
      text += chunk;
    });
    req.on("end", function () {
      try {
        resolve(JSON.parse(text));
      } catch (error) {
        resolve({}); 
      }
    });
  });
}


function getSession(req) {
  const cookieText = req.headers.cookie || "";
  const parts = cookieText.split(";");

  for (let i = 0; i < parts.length; i++) {
    const pair = parts[i].trim().split("=");
    if (pair[0] === "session") {
      return sessions[pair[1]];
    }
  }
  return undefined;
}

function requireRole(session, res, role) {
  if (!session) {
    sendJson(res, 401, { message: "Please login first." });
    return false;
  }
  if (session.role !== role) {
    sendJson(res, 403, { message: "You are not allowed to do this." });
    return false;
  }
  return true;
}

async function registerUser(req, res) {
  const body = await readBody(req);

  if (!body.name || !body.email || !body.password ||
      (body.role !== "donor" && body.role !== "receiver")) {
    return sendJson(res, 400, { message: "Please fill all the fields correctly." });
  }

  const [existing] = await db.query(
    "SELECT user_id FROM users WHERE email = ?", [body.email]);
  if (existing.length > 0) {
    return sendJson(res, 400, { message: "This email is already registered." });
  }

  await db.query(
    "INSERT INTO users (name, email, password, role) VALUES (?, ?, ?, ?)",
    [body.name, body.email, body.password, body.role]);

  sendJson(res, 200, { message: "Registration successful! Please login." });
}

async function loginUser(req, res, isAdminLogin) {
  const body = await readBody(req);

  const [rows] = await db.query(
    "SELECT * FROM users WHERE email = ? AND password = ?",
    [body.email, body.password]);

  if (rows.length === 0) {
    return sendJson(res, 401, { message: "Wrong email or password." });
  }

  const user = rows[0];

  if (isAdminLogin && user.role !== "admin") {
    return sendJson(res, 403, { message: "This is not an admin account." });
  }
  if (!isAdminLogin && user.role === "admin") {
    return sendJson(res, 403, { message: "Admins must use the Admin Login page." });
  }

  const token = crypto.randomBytes(16).toString("hex");
  sessions[token] = {
    token: token,
    userId: user.user_id,
    name: user.name,
    role: user.role
  };

  res.setHeader("Set-Cookie", "session=" + token + "; HttpOnly; Path=/");
  sendJson(res, 200, { role: user.role });
}

function logoutUser(res, session) {
  if (session) {
    delete sessions[session.token];
  }
  res.setHeader("Set-Cookie", "session=; Max-Age=0; Path=/");
  sendJson(res, 200, { message: "Logged out." });
}

async function addDonation(req, res, session) {
  const body = await readBody(req);

  if (!body.foodType || !body.quantity || !body.location || !body.availableUntil) {
    return sendJson(res, 400, { message: "Please fill all the fields." });
  }

  const availableUntil = body.availableUntil.replace("T", " ");

  await db.query(
    "INSERT INTO donations (donor_id, food_type, quantity, location, available_until) VALUES (?, ?, ?, ?, ?)",
    [session.userId, body.foodType, body.quantity, body.location, availableUntil]);

  sendJson(res, 200, { message: "Thank you! Your donation has been added." });
}

async function getMyDonations(res, session) {
  const [rows] = await db.query(
    "SELECT donation_id, food_type, quantity, location, status " +
    "FROM donations WHERE donor_id = ? ORDER BY donation_id DESC",
    [session.userId]);
  sendJson(res, 200, rows);
}

const previousStatus = {
  Collected: "Requested",
  Distributed: "Collected"
};

async function changeDonationStatus(req, res, session, donationId) {
  const body = await readBody(req);
  const before = previousStatus[body.status];

  if (!before) {
    return sendJson(res, 400, { message: "Invalid status." });
  }

  const [result] = await db.query(
    "UPDATE donations SET status = ? WHERE donation_id = ? AND donor_id = ? AND status = ?",
    [body.status, donationId, session.userId, before]);

  if (result.affectedRows === 0) {
    return sendJson(res, 400, { message: "This status cannot be changed." });
  }
  sendJson(res, 200, { message: "Status updated." });
}

async function searchFood(res, searchText) {
  const like = "%" + searchText + "%";

  const [rows] = await db.query(
    "SELECT donation_id, food_type, quantity, location, " +
    "DATE_FORMAT(available_until, '%Y-%m-%d %H:%i') AS available_until " +
    "FROM donations " +
    "WHERE status = 'Available' AND (food_type LIKE ? OR location LIKE ?) " +
    "ORDER BY donation_id DESC",
    [like, like]);
  sendJson(res, 200, rows);
}

async function requestFood(req, res, session) {
  const body = await readBody(req);

  const [result] = await db.query(
    "UPDATE donations SET status = 'Requested' WHERE donation_id = ? AND status = 'Available'",
    [body.donationId]);

  if (result.affectedRows === 0) {
    return sendJson(res, 400, { message: "Sorry, this food is no longer available." });
  }

  await db.query(
    "INSERT INTO requests (donation_id, receiver_id) VALUES (?, ?)",
    [body.donationId, session.userId]);

  sendJson(res, 200, { message: "Food requested successfully!" });
}

async function getMyRequests(res, session) {
  const [rows] = await db.query(
    "SELECT r.request_id, d.food_type, d.quantity, d.location, d.status " +
    "FROM requests r JOIN donations d ON r.donation_id = d.donation_id " +
    "WHERE r.receiver_id = ? ORDER BY r.request_id DESC",
    [session.userId]);
  sendJson(res, 200, rows);
}

async function getAllUsers(res) {
  const [rows] = await db.query("SELECT user_id, name, email, role FROM users");
  sendJson(res, 200, rows);
}

async function deleteUser(res, userId) {
  await db.query("DELETE FROM users WHERE user_id = ? AND role <> 'admin'", [userId]);
  sendJson(res, 200, { message: "User deleted." });
}

async function getAllDonations(res) {
  const [rows] = await db.query(
    "SELECT d.donation_id, d.food_type, d.quantity, d.location, d.status, u.name AS donor_name " +
    "FROM donations d JOIN users u ON d.donor_id = u.user_id " +
    "ORDER BY d.donation_id DESC");
  sendJson(res, 200, rows);
}

async function deleteDonation(res, donationId) {
 
  await db.query("DELETE FROM donations WHERE donation_id = ?", [donationId]);
  sendJson(res, 200, { message: "Donation deleted." });
}

async function getAllRequests(res) {
  const [rows] = await db.query(
    "SELECT r.request_id, d.food_type, d.status, u.name AS receiver_name, u.email AS receiver_email " +
    "FROM requests r " +
    "JOIN donations d ON r.donation_id = d.donation_id " +
    "JOIN users u ON r.receiver_id = u.user_id " +
    "ORDER BY r.request_id DESC");
  sendJson(res, 200, rows);
}

async function deleteRequest(res, requestId) {

  await db.query(
    "UPDATE donations d JOIN requests r ON r.donation_id = d.donation_id " +
    "SET d.status = 'Available' WHERE r.request_id = ? AND d.status = 'Requested'",
    [requestId]);

  await db.query("DELETE FROM requests WHERE request_id = ?", [requestId]);
  sendJson(res, 200, { message: "Request deleted." });
}

async function handleApi(req, res, pathname, searchParams) {
  const method = req.method;
  const session = getSession(req);
  let match;

  if (method === "POST" && pathname === "/api/register") {
    return registerUser(req, res);
  }
  if (method === "POST" && pathname === "/api/login") {
    return loginUser(req, res, false);
  }
  if (method === "POST" && pathname === "/api/admin-login") {
    return loginUser(req, res, true);
  }
  if (method === "POST" && pathname === "/api/logout") {
    return logoutUser(res, session);
  }
  if (method === "GET" && pathname === "/api/me") {
    if (!session) {
      return sendJson(res, 401, { message: "Please login first." });
    }
    return sendJson(res, 200, { name: session.name, role: session.role });
  }

  if (method === "POST" && pathname === "/api/donations") {
    if (!requireRole(session, res, "donor")) return;
    return addDonation(req, res, session);
  }
  if (method === "GET" && pathname === "/api/my-donations") {
    if (!requireRole(session, res, "donor")) return;
    return getMyDonations(res, session);
  }
  match = pathname.match(/^\/api\/donations\/(\d+)\/status$/);
  if (method === "POST" && match) {
    if (!requireRole(session, res, "donor")) return;
    return changeDonationStatus(req, res, session, match[1]);
  }

  if (method === "GET" && pathname === "/api/food") {
    if (!requireRole(session, res, "receiver")) return;
    return searchFood(res, searchParams.get("search") || "");
  }
  if (method === "POST" && pathname === "/api/requests") {
    if (!requireRole(session, res, "receiver")) return;
    return requestFood(req, res, session);
  }
  if (method === "GET" && pathname === "/api/my-requests") {
    if (!requireRole(session, res, "receiver")) return;
    return getMyRequests(res, session);
  }

  if (method === "GET" && pathname === "/api/admin/users") {
    if (!requireRole(session, res, "admin")) return;
    return getAllUsers(res);
  }
  match = pathname.match(/^\/api\/admin\/users\/(\d+)$/);
  if (method === "DELETE" && match) {
    if (!requireRole(session, res, "admin")) return;
    return deleteUser(res, match[1]);
  }

  if (method === "GET" && pathname === "/api/admin/donations") {
    if (!requireRole(session, res, "admin")) return;
    return getAllDonations(res);
  }
  match = pathname.match(/^\/api\/admin\/donations\/(\d+)$/);
  if (method === "DELETE" && match) {
    if (!requireRole(session, res, "admin")) return;
    return deleteDonation(res, match[1]);
  }

  if (method === "GET" && pathname === "/api/admin/requests") {
    if (!requireRole(session, res, "admin")) return;
    return getAllRequests(res);
  }
  match = pathname.match(/^\/api\/admin\/requests\/(\d+)$/);
  if (method === "DELETE" && match) {
    if (!requireRole(session, res, "admin")) return;
    return deleteRequest(res, match[1]);
  }

  // Nothing matched
  sendJson(res, 404, { message: "Not found." });
}

const fileTypes = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript"
};

function serveFile(res, pathname) {
  if (pathname === "/") {
    pathname = "/index.html";
  }

  const filePath = path.join(PUBLIC_FOLDER, path.normalize(pathname));

  // Safety: never send files from outside the "public" folder
  if (!filePath.startsWith(PUBLIC_FOLDER)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }

  fs.readFile(filePath, function (error, data) {
    if (error) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      return res.end("Page not found");
    }
    const type = fileTypes[path.extname(filePath)] || "text/plain";
    res.writeHead(200, { "Content-Type": type });
    res.end(data);
  });
}

const server = http.createServer(async function (req, res) {
  const url = new URL(req.url, "http://localhost");

  try {
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url.pathname, url.searchParams);
    } else {
      serveFile(res, url.pathname);
    }
  } catch (error) {
    console.log("Error:", error.message);
    sendJson(res, 500, { message: "Something went wrong on the server." });
  }
});

server.listen(PORT, function () {
  console.log("Server running at http://localhost:" + PORT);

  db.query("SELECT 1")
    .then(function () {
      console.log("Connected to MySQL database.");
    })
    .catch(function (error) {
      console.log("Could not connect to MySQL: " + error.message);
      console.log("Check dbConfig in server.js and make sure you ran database.sql");
    });
});
