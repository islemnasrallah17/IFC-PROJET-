import express from "express";
import {
  addUser,
  loginUser,
  getUsers,
  changeRole
} from "../controllers/user.controller.js";

const router = express.Router();

router.post("/login",       loginUser);
router.post("/add",         addUser);
router.get("/",             getUsers);
router.post("/change-role", changeRole);

export default router;