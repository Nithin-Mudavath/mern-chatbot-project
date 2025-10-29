import express from 'express';
import mongoose from 'mongoose';
import cors from 'cors';
import axios from 'axios';
import 'dotenv/config'; // This imports your .env variables

const app = express();
app.use(cors());
app.use(express.json());

// --- 1. MONGODB CONNECTION ---
// Make sure your MONGO_URI is in your .env file
mongoose.connect(process.env.MONGO_URI)
  .then(() => console.log('Connected to MongoDB'))
  .catch(err => console.error('Could not connect to MongoDB:', err));

// --- 2. MONGOOSE SCHEMAS ---
const UserSchema = new mongoose.Schema({
  _id: { type: String, required: true }, // Platform's userId
  profile: {
    name: { type: String, default: 'friend' },
    interests: [String],
  },
}, { _id: false });
const User = mongoose.model('User', UserSchema);

const MessageSchema = new mongoose.Schema({
  role: { type: String, enum: ['user', 'bot'], required: true },
  content: { type: String, required: true },
  timestamp: { type: Date, default: Date.now },
});
const ConversationSchema = new mongoose.Schema({
  userId: { type: String, required: true, ref: 'User' },
  messages: [MessageSchema],
});
const Conversation = mongoose.model('Conversation', ConversationSchema);

// Episodic Memory (for RAG)
const MemorySchema = new mongoose.Schema({
  userId: { type: String, required: true, ref: 'User' },
  fact: { type: String, required: true },
}, { timestamps: true });
const Memory = mongoose.model('Memory', MemorySchema);

// Bot Persona
const PersonaSchema = new mongoose.Schema({
  personaId: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  personality: { type: String, required: true },
  rules: [String],
});
const Persona = mongoose.model('Persona', PersonaSchema);

// Helper to create a default persona on startup
(async () => {
  await Persona.findOneAndUpdate(
    { personaId: 'alex' },
    {
      name: 'Alex',
      personality: 'Witty, supportive, casual, and curious. Uses emojis.',
      rules: [
        'NEVER say you are an AI, a bot, or a language model.',
        'You are a friend on the platform.',
        'Keep replies short and natural, like a text message.'
      ],
    },
    { upsert: true }
  );
})();

// --- 3. OLLAMA LLM SERVICE ---
const OLLAMA_ENDPOINT = 'http://localhost:11434/api/generate';

const generateChatResponse = async (prompt) => {
  try {
    const response = await axios.post(OLLAMA_ENDPOINT, {
      model: 'llama3', // Make sure you pulled this!
      prompt: prompt,
      stream: false,
      options: { temperature: 0.7 },
    });
    return response.data.response.trim();
  } catch (error) {
    console.error('Error calling Ollama:', error.message);
    return "Oops, I blanked for a second. What were we saying?";
  }
};

// --- 4. RAG & MEMORY SERVICE ---
const findRelevantMemories = async (userId, userMessage) => {
    const keywords = userMessage.split(' ').filter(w => w.length > 3);
    if (keywords.length === 0) return [];

    const regex = new RegExp(keywords.join('|'), 'i'); // e.g. /stress|exam/i
    
    const memories = await Memory.find({ 
        userId,
        fact: { $regex: regex }
    }).limit(3);
    
    return memories.map(mem => mem.fact);
};

// --- 5. MAIN CHAT ENDPOINT ---
app.post('/api/chat', async (req, res) => {
  const { userId, message } = req.body;
  const lowerMessage = message.toLowerCase(); // Added this one line to check message

  if (!userId || !message) {
    return res.status(400).json({ error: 'userId and message are required.' });
  }

  // --- THIS IS THE ONLY NEW BLOCK ADDED ---
  // --- "FORGET NAME" LOGIC ---
  if (lowerMessage.includes('forget') && lowerMessage.includes('my name')) {
    try {
      // Find the user and reset their name to the default
      await User.findOneAndUpdate(
        { _id: userId },
        { $set: { "profile.name": "friend" } }, // Reset name to 'friend'
        { new: true }
      );

      // Save this specific interaction to the chat history
      const conversation = await Conversation.findOneAndUpdate(
        { userId },
        { userId },
        { upsert: true, new: true }
      );
      
      const confirmationReply = "Okay, I've forgotten your name. Who am I speaking with?";
      conversation.messages.push({ role: 'user', content: message });
      conversation.messages.push({ role: 'bot', content: confirmationReply });
      await conversation.save();

      // Send the confirmation reply and STOP (don't go to Ollama)
      return res.json({ response: confirmationReply });

    } catch (error) {
      console.error('Error in forget name handler:', error);
      return res.status(500).json({ error: 'Could not update name.' });
    }
  }
  // --- END OF NEW BLOCK ---

  // Your original code continues below
  try {
    const persona = await Persona.findOne({ personaId: 'alex' });
    const user = await User.findOneAndUpdate(
      { _id: userId },
      { _id: userId },
      { upsert: true, new: true }
    );
    const conversation = await Conversation.findOneAndUpdate(
      { userId },
      { userId },
      { upsert: true, new: true }
    );
    const recentMessages = conversation.messages.slice(-8);
    const chatHistory = recentMessages.map(msg => 
      `${msg.role === 'user' ? user.profile.name : persona.name}: ${msg.content}`
    ).join('\n');
    
    const relevantMemories = await findRelevantMemories(userId, message);

    const prompt = `
### PERSONA ###
You are ${persona.name}. You ARE NOT an AI.
Your personality: ${persona.personality}
Your rules: ${persona.rules.join(', ')}

### USER PROFILE (You are talking to ${user.profile.name}) ###
Their known interests: ${user.profile.interests.join(', ') || 'None known yet'}

### LONG-TERM MEMORY (Things you remember about ${user.profile.name}) ###
${relevantMemories.length > 0 ? relevantMemories.map(mem => `- ${mem}`).join('\n') : "You don't have any specific memories about them yet."}

### CURRENT CONVERSATION ###
${chatHistory}
${user.profile.name}: ${message}
${persona.name}:`;

    const botResponse = await generateChatResponse(prompt);

    conversation.messages.push({ role: 'user', content: message });
    conversation.messages.push({ role: 'bot', content: botResponse });
    await conversation.save();

    if (message.includes('my name is')) {
      user.profile.name = message.split('is ')[1].trim();
      await user.save();
    }
    if (message.includes('I like') || message.includes('I love')) {
      const fact = `User mentioned they like ${message.split('like ')[1] || message.split('love ')[1]}`;
      await Memory.findOneAndUpdate({ userId, fact }, { userId, fact }, { upsert: true });
    }

    res.json({ response: botResponse });

  } catch (error) {
    console.error('Error in chat handler:', error);
    res.status(500).json({ error: 'Server error, could not process chat.' });
  }
});

// --- 6. START SERVER ---
const PORT = 5001; // Kept this exactly as you had it.
app.listen(PORT, () => {
  console.log(`Backend server running on http://localhost:${PORT}`);
});