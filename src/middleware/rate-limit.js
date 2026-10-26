const rateLimit=require("express-rate-limit");
const apiLimiter=rateLimit({
 windowMs:60000,limit:120,standardHeaders:"draft-7",legacyHeaders:false,
 message:{error:"Too many requests. Please wait a moment and try again."}
});
module.exports={apiLimiter};
