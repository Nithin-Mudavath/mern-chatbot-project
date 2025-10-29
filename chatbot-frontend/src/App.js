import React, { useState, useRef, useEffect } from 'react';
import axios from 'axios';
import './App.css';

const API_URL = 'http://localhost:5001/api/chat';
const USER_ID = 'local-test-user-001';

function App() {
  const [messages, setMessages] = useState([
    { role: 'bot', content: "Hey! I'm Alex. What's on your mind?" }
  ]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  // Create a ref to attach to the message list div
  const messageListRef = useRef(null);

  const handleSend = async () => {
    if (!input.trim()) return;

    const userMessage = { role: 'user', content: input };
    setMessages(prev => [...prev, userMessage]);
    setInput('');
    setIsLoading(true);

    try {
      const response = await axios.post(API_URL, {
        userId: USER_ID,
        message: input,
      });
      const botMessage = { role: 'bot', content: response.data.response };
      setMessages(prev => [...prev, botMessage]);
    } catch (error) {
      console.error('Error fetching chat response:', error);
      const errorMessage = { role: 'bot', content: 'Sorry, I hit a snag. Try again?' };
      setMessages(prev => [...prev, errorMessage]);
    } finally {
      setIsLoading(false);
    }
  };

  // This hook runs every time the 'messages' array changes
  useEffect(() => {
    // Scrolls the message list to the bottom
    if (messageListRef.current) {
      messageListRef.current.scrollTop = messageListRef.current.scrollHeight;
    }
  }, [messages]);

  return (
    <div className="App">
      <div className="chat-window">
        <div className="header">Chat with Alex</div>

        {/* Attach the ref to the message list */}
        <div className="message-list" ref={messageListRef}>
          
          {messages.map((msg, index) => (
            <div key={index} className={`message ${msg.role}`}>
              {msg.content}
            </div>
          ))}
          {isLoading && <div className="message bot typing">Alex is typing...</div>}
        </div>
        
        <div className="input-area">
          <input
            type="text"
            value={input}
            // THIS IS THE CORRECTED LINE
            onChange={(e) => setInput(e.target.value)}
            onKeyPress={(e) => e.key === 'Enter' && !isLoading && handleSend()}
            placeholder="Type your message..."
            disabled={isLoading}
          />
          <button onClick={handleSend} disabled={isLoading}>
            Send
          </button>
        </div>
      </div>
    </div>
  );
}

export default App;