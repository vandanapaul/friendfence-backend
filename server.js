const express = require("express");
const cors = require("cors");
const mongoose = require("mongoose");
const http = require("http");
const socketIo = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

// Middleware
app.use(cors());
app.use(express.json());

// MongoDB Connection
mongoose.connect("mongodb+srv://vandanaformal_db_user:mongodb2026@friendfence-cluster.ghwvuic.mongodb.net/friendfence?retryWrites=true&w=majority")
  .then(() => console.log("✅ MongoDB Connected"))
  .catch(err => console.log("❌ MongoDB Error:", err));

// ============ MODELS ============
const userSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: String,
  password: { type: String, required: true },
  role: { type: String, enum: ["parent", "child"], required: true },
  parentId: String,
  customId: String,
  age: Number,
  createdAt: { type: Date, default: Date.now }
});

const messageSchema = new mongoose.Schema({
  sender: String,
  senderId: String,
  receiver: String,
  receiverId: String,
  text: String,
  isFlagged: Boolean,
  timestamp: { type: Date, default: Date.now }
});

const friendshipSchema = new mongoose.Schema({
  user1: String,
  user1Id: String,
  user2: String,
  user2Id: String,
  status: { type: String, default: "pending" }
});

const User = mongoose.model("User", userSchema);
const Message = mongoose.model("Message", messageSchema);
const Friendship = mongoose.model("Friendship", friendshipSchema);

// ============ USER ROUTES ============

// Register Parent with Child
app.post("/api/parent/register", async (req, res) => {
  try {
    const { parentName, parentPhone, parentPassword, childName, childAge } = req.body;
    
    let existingParent = await User.findOne({ name: parentName, role: "parent" });
    if (existingParent) {
      return res.status(400).json({ success: false, error: "Parent already exists! Please login." });
    }
    
    const parent = new User({
      name: parentName,
      email: parentPhone,
      password: parentPassword,
      role: "parent",
      customId: "P" + Date.now()
    });
    await parent.save();
    
    const child = new User({
      name: childName,
      email: `${childName}@child`,
      password: `${childName}123`,
      role: "child",
      parentId: parent.customId,
      age: parseInt(childAge)
    });
    await child.save();
    
    res.json({ 
      success: true, 
      parent: { name: parent.name, customId: parent.customId, _id: parent._id },
      child: { name: child.name, password: `${childName}123`, age: child.age, _id: child._id }
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Login User
app.post("/api/login", async (req, res) => {
  try {
    const { username, password, role } = req.body;
    
    const user = await User.findOne({
      $or: [{ name: username }, { customId: username }],
      password: password,
      role: role
    });
    
    if (!user) {
      return res.status(401).json({ success: false, error: "Invalid credentials" });
    }
    
    res.json({ 
      success: true, 
      user: { 
        _id: user._id, 
        name: user.name, 
        customId: user.customId, 
        role: user.role,
        parentId: user.parentId,
        age: user.age
      } 
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Get children of a parent (FIXED)
app.get("/api/parent/children/:parentId", async (req, res) => {
  try {
    console.log("Fetching children for parentId:", req.params.parentId);
    
    // First find the parent by MongoDB _id
    const parent = await User.findById(req.params.parentId);
    if (!parent) {
      console.log("Parent not found with _id:", req.params.parentId);
      return res.json([]);
    }
    
    console.log("Parent found:", parent.name, "customId:", parent.customId);
    
    // Find children using parent's customId OR parent's _id (for backward compatibility)
    let children = await User.find({ 
      role: "child",
      $or: [
        { parentId: parent.customId },
        { parentId: parent._id.toString() }
      ]
    });
    
    // If no children found with parentId, also check if any child has this parent's _id as parentId
    if (children.length === 0) {
      children = await User.find({ 
        role: "child",
        parentId: parent._id.toString()
      });
    }
    
    console.log(`Found ${children.length} children for parent ${parent.name}`);
    res.json(children);
  } catch (error) {
    console.error("Error in /api/parent/children:", error);
    res.json([]);
  }
});

// Get all children (for suggestions)
app.get("/api/children", async (req, res) => {
  try {
    const children = await User.find({ role: "child" }).select("name age _id");
    res.json(children);
  } catch (error) {
    res.json([]);
  }
});

// Get all users for admin
app.get("/api/admin/users", async (req, res) => {
  try {
    const users = await User.find({}).sort({ role: 1, createdAt: -1 });
    res.json(users);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ============ FRIEND ROUTES ============

// Send friend request
app.post("/api/friends/request", async (req, res) => {
  try {
    const { fromUser, fromUserId, toUser, toUserId } = req.body;
    
    let existing = await Friendship.findOne({
      $or: [
        { user1: fromUser, user2: toUser },
        { user1: toUser, user2: fromUser }
      ]
    });
    
    if (existing) {
      return res.status(400).json({ error: "Request already sent or already friends" });
    }
    
    const request = new Friendship({
      user1: fromUser,
      user1Id: fromUserId,
      user2: toUser,
      user2Id: toUserId,
      status: "pending"
    });
    
    await request.save();
    res.json({ success: true, request });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get friend requests for a user
app.get("/api/friend-requests/:userId", async (req, res) => {
  try {
    const user = await User.findById(req.params.userId);
    if (!user) return res.json([]);
    
    const requests = await Friendship.find({ 
      user2: user.name, 
      status: "pending" 
    });
    
    const requestsWithDetails = await Promise.all(requests.map(async (req) => {
      const fromUser = await User.findOne({ name: req.user1 });
      return {
        _id: req._id,
        fromUser: { name: fromUser?.name, _id: fromUser?._id }
      };
    }));
    
    res.json(requestsWithDetails);
  } catch (error) {
    res.json([]);
  }
});

// Approve friend request
app.post("/api/friends/approve/:requestId", async (req, res) => {
  try {
    const request = await Friendship.findById(req.params.requestId);
    if (!request) return res.status(404).json({ error: "Request not found" });
    
    request.status = "accepted";
    await request.save();
    
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get friends list
app.get("/api/friends/:userId", async (req, res) => {
  try {
    const user = await User.findById(req.params.userId);
    if (!user) return res.json([]);
    
    const friendships = await Friendship.find({
      $or: [{ user1: user.name }, { user2: user.name }],
      status: "accepted"
    });
    
    const friends = await Promise.all(friendships.map(async (f) => {
      const friendName = f.user1 === user.name ? f.user2 : f.user1;
      const friend = await User.findOne({ name: friendName });
      return {
        _id: friend?._id,
        name: friend?.name
      };
    }));
    
    res.json(friends);
  } catch (error) {
    res.json([]);
  }
});

// REMOVE FRIEND - NEW ENDPOINT (FIXED)
app.delete("/api/friends/remove/:childId/:friendId", async (req, res) => {
  try {
    const { childId, friendId } = req.params;
    
    console.log(`Removing friend: childId=${childId}, friendId=${friendId}`);
    
    // Find the child user
    const child = await User.findById(childId);
    if (!child) {
      return res.status(404).json({ error: "Child not found" });
    }
    
    // Find the friend user
    const friend = await User.findById(friendId);
    if (!friend) {
      return res.status(404).json({ error: "Friend not found" });
    }
    
    // Delete the friendship record
    const result = await Friendship.findOneAndDelete({
      $or: [
        { user1: child.name, user2: friend.name },
        { user1: friend.name, user2: child.name }
      ],
      status: "accepted"
    });
    
    if (!result) {
      return res.status(404).json({ error: "Friendship not found" });
    }
    
    console.log(`Successfully removed friend ${friend.name} from ${child.name}`);
    res.json({ success: true, message: "Friend removed successfully" });
  } catch (error) {
    console.error("Error removing friend:", error);
    res.status(500).json({ error: error.message });
  }
});

// Get flagged messages for a specific child (FIXED with debug)
app.get("/api/messages/flagged/:childId", async (req, res) => {
  try {
    const childId = req.params.childId;
    console.log("Fetching flagged messages for childId:", childId);
    
    const flagged = await Message.find({
      $or: [
        { senderId: childId, isFlagged: true },
        { receiverId: childId, isFlagged: true }
      ]
    }).sort({ timestamp: -1 });
    
    console.log(`Found ${flagged.length} flagged messages for child ${childId}`);
    res.json(flagged);
  } catch (error) {
    console.error("Error fetching flagged messages:", error);
    res.json([]);
  }
});

// ============ MESSAGE ROUTES ============

// Get chat history
app.get("/api/messages/:user1/:user2", async (req, res) => {
  try {
    const messages = await Message.find({
      $or: [
        { sender: req.params.user1, receiver: req.params.user2 },
        { sender: req.params.user2, receiver: req.params.user1 }
      ]
    }).sort({ timestamp: 1 });
    
    res.json(messages);
  } catch (error) {
    res.json([]);
  }
});

// Message safety check
app.post("/check", (req, res) => {
  const message = req.body.message.toLowerCase();
  const badPattern = /(hate|stupid|idiot|kill|dumb|ugly|abuse|badword|fuck|shit|damn|loser|trash|worthless|hell|damn|bloody)/;
  const isUnsafe = badPattern.test(message);
  res.json({ result: isUnsafe ? "UNSAFE" : "SAFE" });
});

// ============ SOCKET.IO REAL-TIME CHAT ============
const onlineUsers = new Map();
const parentSockets = new Map(); // Track parent sockets for real-time flagged alerts

io.on("connection", (socket) => {
  console.log("New user connected:", socket.id);
  
  socket.on("user-online", async (userId) => {
    onlineUsers.set(userId, socket.id);
    
    // Check if this user is a parent
    try {
      const user = await User.findById(userId);
      if (user && user.role === "parent") {
        parentSockets.set(userId, socket.id);
        console.log("Parent connected:", user.name);
      }
    } catch (err) {
      console.error("Error identifying user role:", err);
    }
    
    io.emit("online-users", Array.from(onlineUsers.keys()));
    console.log("Online users:", Array.from(onlineUsers.keys()));
  });
  
  socket.on("send-message", async (data) => {
    const { sender, senderId, receiver, receiverId, message } = data;
    
    // Check for bad words
    const badPattern = /(hate|stupid|idiot|kill|dumb|ugly|abuse|badword|fuck|shit|damn|loser|trash|worthless|hell|damn|bloody)/;
    const isFlagged = badPattern.test(message.toLowerCase());
    
    console.log(`Message from ${sender} to ${receiver}: flagged=${isFlagged}`);
    
    // Save to database
    const newMessage = new Message({
      sender: sender,
      senderId: senderId,
      receiver: receiver,
      receiverId: receiverId,
      text: message,
      isFlagged: isFlagged,
      timestamp: new Date()
    });
    
    await newMessage.save();
    
    // If message is flagged, notify parent of the child (both sender and receiver)
    if (isFlagged) {
      // Find parent of sender
      const senderUser = await User.findById(senderId);
      if (senderUser && senderUser.role === "child" && senderUser.parentId) {
        const parent = await User.findOne({ customId: senderUser.parentId });
        if (parent && parentSockets.has(parent._id.toString())) {
          io.to(parentSockets.get(parent._id.toString())).emit("new-flagged-message", {
            childId: senderId,
            childName: senderUser.name,
            message: message,
            timestamp: new Date()
          });
        }
      }
      
      // Find parent of receiver
      const receiverUser = await User.findById(receiverId);
      if (receiverUser && receiverUser.role === "child" && receiverUser.parentId) {
        const parent = await User.findOne({ customId: receiverUser.parentId });
        if (parent && parentSockets.has(parent._id.toString())) {
          io.to(parentSockets.get(parent._id.toString())).emit("new-flagged-message", {
            childId: receiverId,
            childName: receiverUser.name,
            message: message,
            timestamp: new Date()
          });
        }
      }
    }
    
    // Send to receiver if online
    const receiverSocketId = onlineUsers.get(receiverId);
    if (receiverSocketId) {
      io.to(receiverSocketId).emit("new-message", {
        sender: sender,
        message: message,
        isFlagged: isFlagged,
        timestamp: new Date()
      });
    }
    
    // Send back to sender
    socket.emit("message-sent", {
      receiver: receiver,
      message: message,
      timestamp: new Date()
    });
  });
  
  socket.on("disconnect", () => {
    let disconnectedUser = null;
    for (let [userId, socketId] of onlineUsers.entries()) {
      if (socketId === socket.id) {
        disconnectedUser = userId;
        onlineUsers.delete(userId);
        parentSockets.delete(userId);
        break;
      }
    }
    if (disconnectedUser) {
      io.emit("online-users", Array.from(onlineUsers.keys()));
      console.log("User disconnected:", disconnectedUser);
    }
  });
});

// ============ START SERVER ============
const PORT = process.env.port ||3000;
server.listen(PORT, () => {
  console.log(`✅ Server running  `);
  console.log(`✅ Socket.io ready for real-time chat`);
});