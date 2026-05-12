import express from "express";
import { addActivityLog, getActivityLog } from "../controllers/user.controller.js";

const router = express.Router();

router.post("/", addActivityLog);
router.get("/",  getActivityLog);

export default router;