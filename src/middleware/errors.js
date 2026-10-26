const path=require("path");
function notFound(req,res){
 if(req.path.startsWith("/api/"))return res.status(404).json({error:"API route not found"});
 return res.status(404).sendFile(path.join(__dirname,"../../public/404.html"));
}
function errorHandler(err,_req,res,_next){
 console.error("Request error:",err.message);
 if(res.headersSent)return;
 res.status(500).json({error:"Something went wrong. Please try again."});
}
module.exports={notFound,errorHandler};
