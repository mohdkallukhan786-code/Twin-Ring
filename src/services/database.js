const {Pool}=require("pg");
let pool;
function getPool(){
 if(!process.env.DATABASE_URL)return null;
 if(!pool)pool=new Pool({
  connectionString:process.env.DATABASE_URL,
  ssl:process.env.NODE_ENV==="production"?{rejectUnauthorized:false}:false,
  max:5,idleTimeoutMillis:10000,connectionTimeoutMillis:5000
 });
 return pool;
}
async function getDatabaseStatus(){
 const db=getPool();
 if(!db)return {configured:false,connected:false};
 try{await db.query("SELECT 1");return {configured:true,connected:true};}
 catch{return {configured:true,connected:false};}
}
module.exports={getPool,getDatabaseStatus};
