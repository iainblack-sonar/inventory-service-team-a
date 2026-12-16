# API Specification

All endpoints below are served under the `/api` prefix. `GET /health` is served at the root (outside `/api`) and returns `{"ok": true}`.

Authenticated endpoints require the header `Authorization: Bearer <token>`. Errors are returned as `{"error": "<CODE>"}` where `<CODE>` is one of `VALIDATION` (400), `UNAUTHORIZED` (401), `INVALID_CREDENTIALS` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `CONFLICT` (409), `INSUFFICIENT_STOCK` (409), or `INTERNAL` (500). Unknown `/api/*` paths return `404` with `{"error": "NOT_FOUND"}`.

Paginated list endpoints accept `page` (default `1`) and `limit` (default `20`, maximum `100`).

## Endpoint List

---

### 1. POST /api/auth/login
* **Method**: `POST`
* **Access**: Public (rate limited per IP; see `LOGIN_RATE_LIMIT`)
* **Request Body**:
  ```json
  {
    "email": "admin@demo.com",
    "password": "Demo@12345"
  }
  ```
* **Successful Response (200 OK)**:
  ```json
  {
    "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
    "role": "admin"
  }
  ```
* **Possible Error Codes**: `400`, `401`, `429`

---

### 2. POST /api/users
* **Method**: `POST`
* **Access**: Admin (create accounts)
* **Request Body**:
  ```json
  {
    "email": "staff01@example.com",
    "name": "Staff One",
    "password": "password123",
    "role": "staff"
  }
  ```
  `role` is `admin` or `staff`; `password` is 8 to 100 characters.
* **Successful Response (201 Created)**:
  ```json
  {
    "id": 3,
    "email": "staff01@example.com",
    "name": "Staff One",
    "role": "staff",
    "is_active": 1,
    "created_at": "2026-10-27 10:00:00"
  }
  ```
* **Possible Error Codes**: `400`, `401`, `403`, `409`

---

### 3. GET /api/dashboard/summary
* **Method**: `GET`
* **Access**: Staff+ (Admin, Staff)
* **Query Parameters**: None
* **Successful Response (200 OK)**:
  ```json
  {
    "total_products": 150,
    "low_stock_count": 5,
    "recent_movements": [
      {
        "id": 10,
        "product_id": 1,
        "type": "IN",
        "quantity_change": 20,
        "quantity_after": 30,
        "reason": "Additional stock received",
        "created_by": 1,
        "created_at": "2026-10-27 12:00:00"
      }
    ]
  }
  ```
  `recent_movements` holds the 10 most recent movements.
* **Possible Error Codes**: `401`

---

### 4. GET /api/categories
* **Method**: `GET`
* **Access**: Staff+
* **Query Parameters**: None
* **Successful Response (200 OK)**:
  ```json
  [
    {
      "id": 1,
      "name": "Phones"
    }
  ]
  ```
* **Possible Error Codes**: `401`

---

### 5. POST /api/categories
* **Method**: `POST`
* **Access**: Admin
* **Request Body**:
  ```json
  {
    "name": "Laptop"
  }
  ```
* **Successful Response (201 Created)**:
  ```json
  {
    "id": 2,
    "name": "Laptop"
  }
  ```
* **Possible Error Codes**: `400`, `401`, `403`, `409`

---

### 6. GET /api/products
* **Method**: `GET`
* **Access**: Staff+
* **Query Parameters**:
  * `q` (string): Search by name or SKU
  * `category_id` (number): Filter by category
  * `low_stock` (string): Set to `1` to filter low-stock products
  * `page` (number): Current page
  * `limit` (number): Number of products per page
* **Note**: Only active products are listed. Unknown query parameters are rejected with `400`.
* **Successful Response (200 OK)**:
  ```json
  {
    "items": [
      {
        "id": 1,
        "sku": "PHONE-001",
        "name": "iPhone 15",
        "category_id": 1,
        "quantity": 10,
        "min_quantity": 5,
        "is_active": 1,
        "created_at": "2026-10-27 09:00:00",
        "updated_at": "2026-10-27 09:00:00"
      }
    ],
    "total": 1,
    "page": 1
  }
  ```
* **Possible Error Codes**: `400`, `401`

---

### 7. POST /api/products
* **Method**: `POST`
* **Access**: Admin
* **Note**: The initial quantity is always `0`; use a stock movement to add stock. Unknown fields (including `quantity`) are rejected with `400`.
* **Request Body**:
  ```json
  {
    "sku": "LAPTOP-001",
    "name": "MacBook Air",
    "category_id": 2,
    "min_quantity": 3
  }
  ```
  `category_id` is optional; `min_quantity` defaults to `0`.
* **Successful Response (201 Created)**:
  ```json
  {
    "id": 5,
    "sku": "LAPTOP-001",
    "name": "MacBook Air",
    "category_id": 2,
    "quantity": 0,
    "min_quantity": 3,
    "is_active": 1,
    "created_at": "2026-10-27 09:30:00",
    "updated_at": "2026-10-27 09:30:00"
  }
  ```
* **Possible Error Codes**: `400`, `401`, `403`, `409` (duplicate SKU)

---

### 8. PATCH /api/products/:id
* **Method**: `PATCH`
* **Access**: Admin
* **Note**: Updating the `quantity` field is not supported. Accepted fields are `sku`, `name`, `category_id`, `min_quantity` and `is_active` (`0` or `1`); at least one is required.
* **Request Body**:
  ```json
  {
    "name": "MacBook Air M2",
    "min_quantity": 5
  }
  ```
* **Successful Response (200 OK)**:
  ```json
  {
    "id": 5,
    "sku": "LAPTOP-001",
    "name": "MacBook Air M2",
    "category_id": 2,
    "quantity": 10,
    "min_quantity": 5,
    "is_active": 1,
    "created_at": "2026-10-27 09:30:00",
    "updated_at": "2026-10-27 11:00:00"
  }
  ```
* **Possible Error Codes**: `400`, `401`, `403`, `404`, `409` (duplicate SKU)

---

### 9. GET /api/products/low-stock
* **Method**: `GET`
* **Access**: Staff+
* **Query Parameters**: None
* **Note**: Active products where `quantity <= min_quantity`, most depleted first.
* **Successful Response (200 OK)**:
  ```json
  [
    {
      "id": 2,
      "sku": "MOUSE-001",
      "name": "Wireless mouse",
      "category_id": 3,
      "quantity": 2,
      "min_quantity": 5,
      "is_active": 1,
      "created_at": "2026-10-27 09:00:00",
      "updated_at": "2026-10-27 09:00:00"
    }
  ]
  ```
* **Possible Error Codes**: `401`

---

### 10. POST /api/products/:id/movements
* **Method**: `POST`
* **Access**: Staff+ (the `ADJUST` type is reserved for Admin)
* **Headers**:
  * `Idempotency-Key` (string, required, at most 100 characters)
* **Request Body**:
  ```json
  {
    "type": "IN",
    "quantity": 5,
    "reason": "Additional stock received"
  }
  ```
  * `IN` and `OUT`: `quantity` is a positive integer (the system applies the sign); `reason` is optional.
  * `ADJUST`: `quantity` is a non-zero signed integer; `reason` is required.
* **Successful Response**:
  * **201 Created**: Creates a new stock movement.
  * **200 OK**: Duplicate `Idempotency-Key` (returns the existing movement).
  ```json
  {
    "id": 101,
    "product_id": 1,
    "type": "IN",
    "quantity_change": 5,
    "quantity_after": 15,
    "reason": "Additional stock received",
    "created_by": 1,
    "created_at": "2026-10-27 13:00:00"
  }
  ```
* **Possible Error Codes**:
  * `400 Bad Request`: Invalid input or missing `Idempotency-Key` header.
  * `401 Unauthorized`: Authentication is required.
  * `403 Forbidden`: A `staff` user attempted to submit type `ADJUST`.
  * `404 Not Found`: No active product exists for the specified `:id`.
  * `409 Conflict`: Insufficient stock (when `OUT` or `ADJUST` would reduce stock below zero), or the `Idempotency-Key` was already used for a different product.

---

### 11. GET /api/products/:id/movements
* **Method**: `GET`
* **Access**: Staff+
* **Query Parameters**:
  * `page` (number): Page number
  * `limit` (number): Items per page
* **Successful Response (200 OK)**:
  ```json
  {
    "items": [
      {
        "id": 101,
        "product_id": 1,
        "type": "IN",
        "quantity_change": 5,
        "quantity_after": 15,
        "reason": "Additional stock received",
        "created_by": 1,
        "created_at": "2026-10-27 13:00:00"
      }
    ],
    "total": 1,
    "page": 1
  }
  ```
* **Possible Error Codes**: `400`, `401`, `404`

---

### 12. GET /api/movements
* **Method**: `GET`
* **Access**: Staff+
* **Query Parameters**:
  * `type` (string): Filter by type (`IN`, `OUT`, `ADJUST`)
  * `from` (string): Start date (`YYYY-MM-DD`)
  * `to` (string): End date (`YYYY-MM-DD`); must not be earlier than `from`
  * `page` (number): Page number
  * `limit` (number): Items per page
* **Successful Response (200 OK)**:
  ```json
  {
    "items": [
      {
        "id": 101,
        "product_id": 1,
        "type": "IN",
        "quantity_change": 5,
        "quantity_after": 15,
        "reason": "Additional stock received",
        "created_by": 1,
        "created_at": "2026-10-27 13:00:00"
      }
    ],
    "total": 1,
    "page": 1
  }
  ```
* **Possible Error Codes**: `400`, `401`

---

### 13. GET /api/movements/export
* **Method**: `GET`
* **Access**: Staff+ (Admin, Staff)
* **Query Parameters** (same meaning and validation as `GET /api/movements`; there is no `page` or `limit`):
  * `type` (string, optional): `IN`, `OUT` or `ADJUST`
  * `from` (string, optional): Start date (`YYYY-MM-DD`)
  * `to` (string, optional): End date (`YYYY-MM-DD`), inclusive for the whole UTC day; must not be earlier than `from`
* **Note**: Returns every matching movement, newest first. There is no pagination and no row cap.
* **Successful Response**:
  * **200 OK**: CSV file.
    * Headers: `Content-Type: text/csv; charset=utf-8` and `Content-Disposition: attachment; filename="movements.csv"`
    * Body: a header row, then one row per movement:
      ```csv
      id,product_id,type,quantity_change,quantity_after,reason,created_by,created_at
      101,1,IN,5,15,Additional stock received,1,2026-10-27 13:00:00
      ```
* **CSV format**:
  * Rows end with `\n`. Every row has the 8 columns in the header order.
  * A field that contains `,`, `"`, `\n` or `\r` is wrapped in double quotes, and inner double quotes are doubled.
  * For `reason` and `created_by` only, a value that starts with `=`, `+`, `-`, `@`, tab or CR gets a leading `'`. Numeric fields are never changed, so a negative `quantity_change` stays as is.
  * A missing `reason` or `created_by` is an empty field.
* **Possible Error Codes**:
  * `400 Bad Request`: Malformed `from` or `to`, unknown `type`, or `from` later than `to`. Body: `{"error": "VALIDATION"}`.
  * `401 Unauthorized`: Authentication is required.
  * `403 Forbidden`: The user's role is below Staff.
