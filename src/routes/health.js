const router=require("express").Router();
const {getDatabaseStatus}=require("../services/database");
router.get("/",async(_req,res)=>{
 const db=await getDatabaseStatus();
 res.status(db.configured&&!db.connected?503:200).json({
  ok:db.configured?db.connected:true,app:"wingo",phase:"foundation",
  database:db.configured?(db.connected?"connected":"unavailable"):"not_configured",
  timestamp:new Date().toISOString()
 });
});
module.exports=router;
