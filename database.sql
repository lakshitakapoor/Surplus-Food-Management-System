

CREATE DATABASE IF NOT EXISTS surplus_food_db;
USE surplus_food_db;

-- Table 1: users (donors, receivers and admin)
CREATE TABLE IF NOT EXISTS users (
  user_id   INT AUTO_INCREMENT PRIMARY KEY,
  name      VARCHAR(100) NOT NULL,
  email     VARCHAR(100) NOT NULL UNIQUE,
  password  VARCHAR(100) NOT NULL,
  role      ENUM('donor', 'receiver', 'admin') NOT NULL
);

-- Table 2: donations (surplus food added by donors)
CREATE TABLE IF NOT EXISTS donations (
  donation_id     INT AUTO_INCREMENT PRIMARY KEY,
  donor_id        INT NOT NULL,
  food_type       VARCHAR(100) NOT NULL,
  quantity        VARCHAR(50)  NOT NULL,
  location        VARCHAR(200) NOT NULL,
  available_until DATETIME     NOT NULL,
  status          ENUM('Available', 'Requested', 'Collected', 'Distributed')
                  NOT NULL DEFAULT 'Available',
  FOREIGN KEY (donor_id) REFERENCES users(user_id) ON DELETE CASCADE
);

-- Table 3: requests (food requested by receivers)
CREATE TABLE IF NOT EXISTS requests (
  request_id   INT AUTO_INCREMENT PRIMARY KEY,
  donation_id  INT NOT NULL,
  receiver_id  INT NOT NULL,
  FOREIGN KEY (donation_id) REFERENCES donations(donation_id) ON DELETE CASCADE,
  FOREIGN KEY (receiver_id) REFERENCES users(user_id) ON DELETE CASCADE
);

-- Default admin account (INSERT IGNORE skips it if it already exists)
INSERT IGNORE INTO users (name, email, password, role)
VALUES ('Admin', 'admin@surplus.com', 'admin123', 'admin');
