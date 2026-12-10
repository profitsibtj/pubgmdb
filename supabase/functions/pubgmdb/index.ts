import express from "express";
import { createApiRouter } from "../../../api/router";

const app = express();
app.use("/pubgmdb/api", createApiRouter());
app.listen(8000);
