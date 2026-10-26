require("dotenv").config();
const express = require("express");
const helmet = require("helmet");
const path = require("path");
const { apiLimiter } = require("./src/middleware/rate-limit");
const healthRoutes = require("./src/routes/health");
const { notFound, errorHandler } = require("./src/middleware/errors");

const app = express();
app.disable("x-powered-by");
app.use(helmet({
  contentSecurityPolicy: { directives: {
    defaultSrc:["'self'"], styleSrc:["'self'"], scriptSrc:["'self'"],
    imgSrc:["'self'","data:"], connectSrc:["'self'"], fontSrc:["'self'"],
    objectSrc:["'none'"], baseUri:["'self'"], frameAncestors:["'none'"]
  }}
}));
app.use(express.json({limit:"32kb"}));
app.use("/api", apiLimiter);
app.use("/api/health", healthRoutes);
app.use(express.static(path.join(__dirname,"public"),{extensions:["html"]}));
app.use(notFound);
app.use(errorHandler);
const port = Number(process.env.PORT)||3000;
app.listen(port,"0.0.0.0",()=>console.log(`WinGo app listening on port ${port}`));
