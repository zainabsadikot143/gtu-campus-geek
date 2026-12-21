import { useEffect, useRef, useState } from "react"
import { Plus, MessageSquare, History, BookOpen, Sparkles, Copy, Check, LoaderCircle } from "lucide-react"
import { supabase, campusFetch } from "../lib/supabase"

const API_URL = import.meta.env.PROD ? "" : import.meta.env.VITE_API_URL || "http://127.0.0.1:8000"
const ACTIVE_CHAT_KEY = "gtu_active_conversation"

const WELCOME_MESSAGE = {
  type: "assistant",
  text: "Hi! I'm GTU Campus Geek. Ask about a GTU syllabus topic. Include the subject name for a better match."
}

async function getAccessToken() {
  const {
    data: { session }
  } = await supabase.auth.getSession()

  return session?.access_token || null
}

// Safely format plain-text and common Markdown without rendering raw HTML.
function InlineText({ text }) {
  return text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**")
      ? <strong key={i}>{part.slice(2, -2)}</strong>
      : part.startsWith("`") && part.endsWith("`")
        ? <code key={i} className="rounded bg-white/80 px-1 font-mono text-xs break-all">{part.slice(1, -1)}</code>
        : part
  )
}

function FormattedAnswer({ text }) {
  const lines = String(text || "").split(/\r?\n/)
  const blocks = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line.trim()) continue
    if (line.trim().startsWith("```")) {
      const code = []
      const lang = line.trim().slice(3)
      while (++i < lines.length && !lines[i].trim().startsWith("```")) code.push(lines[i])
      blocks.push(<div key={i} className="overflow-hidden rounded-md bg-ink text-paper"><div className="px-3 pt-2 text-xs opacity-70">{lang || "Code"}</div><pre className="overflow-x-auto whitespace-pre p-3 text-xs leading-relaxed">{code.join("\n")}</pre></div>)
      continue
    }
    const heading = line.match(/^#{1,6}\s+(.+)$/)
    if (heading) {
      blocks.push(<h3 key={i} className="font-semibold text-ink"><InlineText text={heading[1]} /></h3>)
      continue
    }
    const listItem = line.match(/^\s*(?:([-*•])|(\d+)\.)\s+(.+)$/)
    if (listItem) {
      blocks.push(<div key={i} className="flex gap-2"><span aria-hidden="true" className="font-semibold text-teal shrink-0">{listItem[2] ? listItem[2] + "." : "•"}</span><span className="min-w-0"><InlineText text={listItem[3]} /></span></div>)
      continue
    }
    blocks.push(<p key={i} className="whitespace-pre-wrap"><InlineText text={line} /></p>)
  }
  return <div className="space-y-2.5 text-sm leading-relaxed break-words">{blocks}</div>
}

function AnswerDetails({ message }) {
  const [copyStatus, setCopyStatus] = useState("Copy")
  const sources = (message.sources || []).filter(Boolean)
  const labels = sources.filter(s => s.startsWith("Gemini ·") || s.startsWith("Syllabus mode ·"))
  const references = [...new Set(sources.filter(s => !labels.includes(s)))]
  const copyAnswer = async () => {
    try {
      await navigator.clipboard.writeText(message.text + (sources.length ? "\n\nSources: " + sources.join(", ") : ""))
      setCopyStatus("Copied")
    } catch {
      setCopyStatus("Copy unavailable")
    }
  }
  return (
    <div className="mt-3 space-y-2 border-t border-line pt-3">
      {references.length > 0 && (
        <div className="rounded-md border border-line bg-white p-3">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-ink"><BookOpen className="w-3.5 h-3.5 text-teal" /> GTU syllabus references</p>
          <ul className="space-y-2">
            {references.map(source => <li key={source} className="text-xs leading-relaxed text-slate break-words">{source}</li>)}
          </ul>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {[...new Set(labels)].map(label => <span key={label} className="inline-flex items-center gap-1 rounded-full border border-teal/30 bg-white px-2 py-1 text-xs text-teal">{label.startsWith("Gemini") && <Sparkles className="w-3 h-3" />}{label}</span>)}
        <button type="button" onClick={copyAnswer} className="ml-auto inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-slate hover:text-ink hover:bg-white focus-visible:outline-2 focus-visible:outline-teal" aria-label={copyStatus === "Copied" ? "Answer copied" : "Copy answer"}>{copyStatus === "Copied" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}{copyStatus}</button>
      </div>
    </div>
  )
}

function AIAssistant({ setScreen }) {
  const [hasAI, setHasAI] = useState(false)
  useEffect(() => {
    if (import.meta.env.PROD) campusFetch("/api/features").then(r=>r.json()).then(data=>setHasAI(data.gemini===true)).catch(()=>{})
  }, [])
  const [allowGemini, setAllowGemini] = useState(false)
  const [question, setQuestion] = useState("")
  const [messages, setMessages] = useState([WELCOME_MESSAGE])
  const [conversations, setConversations] = useState([])
  const [activeConversationId, setActiveConversationId] = useState(null)
  const [isLoading, setIsLoading] = useState(false)
  const [listLoading, setListLoading] = useState(true)
  // If a chat was open before we left this screen, start in "loading" state
  // so the welcome message doesn't flash before the chat comes back
  const [chatLoading, setChatLoading] = useState(
    () => !!sessionStorage.getItem(ACTIVE_CHAT_KEY)
  )
  const [sidebarOpen, setSidebarOpen] = useState(false)

  const chatContainerRef = useRef(null)

  // Keeps the open chat's ID both in state and in the browser session
  const rememberActiveConversation = (conversationId) => {
    setActiveConversationId(conversationId)
    if (conversationId) {
      sessionStorage.setItem(ACTIVE_CHAT_KEY, conversationId)
    } else {
      sessionStorage.removeItem(ACTIVE_CHAT_KEY)
    }
  }

  // Fetch the list of this user's past chats (for the history panel)
  const loadConversations = async () => {
    try {
      const token = await getAccessToken()
      if (!token) return

      const response = await campusFetch(`${API_URL}/api/conversations`, {
        headers: { Authorization: `Bearer ${token}` }
      })
      const data = await response.json()

      if (data.success) {
        setConversations(data.conversations)
      }
    } catch (error) {
      console.error("Could not load conversations:", error)
    } finally {
      setListLoading(false)
    }
  }

  // Loads every message of one chat onto the screen
  const openConversation = async (conversationId) => {
    if (isLoading) return
    setSidebarOpen(false)
    if (conversationId === activeConversationId) return

    setChatLoading(true)
    try {
      const token = await getAccessToken()
      if (!token) throw new Error("You are not logged in.")

      const response = await campusFetch(
        `${API_URL}/api/conversations/${conversationId}`,
        { headers: { Authorization: `Bearer ${token}` } }
      )
      const data = await response.json()

      if (!data.success) throw new Error(data.message || "Could not load chat.")

      // Chat not found (for example it belonged to another account): start fresh
      if (data.messages.length === 0) {
        setMessages([WELCOME_MESSAGE])
        rememberActiveConversation(null)
        return
      }

      const loadedMessages = []
      data.messages.forEach((message) => {
        loadedMessages.push({ type: "user", text: message.question })
        loadedMessages.push({
          type: "assistant",
          text: message.answer,
          sources: message.sources ? message.sources.split(", ") : []
        })
      })

      setMessages(loadedMessages)
      rememberActiveConversation(conversationId)
    } catch (error) {
      console.error("Could not open conversation:", error)
      rememberActiveConversation(null)
    } finally {
      setChatLoading(false)
    }
  }

  // On arriving at this screen: load the chat list, and reopen the chat
  // that was open before we went to Home (if any)
  useEffect(() => {
    loadConversations()

    const savedConversationId = sessionStorage.getItem(ACTIVE_CHAT_KEY)
    if (savedConversationId) {
      openConversation(savedConversationId)
    }
  }, [])

  // Keep the chat scrolled to the newest message
  useEffect(() => {
    if (chatContainerRef.current) {
      chatContainerRef.current.scrollTop = chatContainerRef.current.scrollHeight
    }
  }, [messages, isLoading, chatLoading])

  // "+ New chat": clear the screen and forget the current conversation
  const startNewChat = () => {
    if (isLoading || chatLoading) return
    rememberActiveConversation(null)
    setMessages([WELCOME_MESSAGE])
    setQuestion("")
    setSidebarOpen(false)
  }

  const askQuestion = async () => {
    if (!question.trim() || isLoading || chatLoading) return

    const userQuestion = question.trim()

    setMessages((previousMessages) => [
      ...previousMessages,
      { type: "user", text: userQuestion }
    ])
    setQuestion("")
    setIsLoading(true)

    try {
      const token = await getAccessToken()
      if (!token) throw new Error("You are not logged in.")

      const response = await campusFetch(`${API_URL}/api/ask`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          question: userQuestion,
          allowGemini,
          // null on a brand-new chat; the backend creates the ID and sends it back
          conversation_id: activeConversationId
        })
      })

     const data = await response.json().catch(() => ({}))

if (!response.ok) {
  if (response.status === 429) {
    throw new Error(
      "AI request limit reached. Please wait and try again later."
    )
  }

  if (response.status >= 500) {
    throw new Error(
      "The AI server is temporarily unavailable. Please try again later."
    )
  }

  throw new Error(
    data.detail || data.message || `Server error (${response.status})`
  )
}

      if (!data.success) {
        throw new Error(data.message || "Something went wrong.")
      }

      setMessages((previousMessages) => [
        ...previousMessages,
        {
          type: "assistant",
          text: data.answer,
          sources: data.sources || []
        }
      ])

      // First answer of a new chat: remember its ID so follow-ups stay in this chat
      if (data.conversation_id) {
        rememberActiveConversation(data.conversation_id)
      }

      // Refresh the history panel so the new/updated chat shows up
      loadConversations()
    } catch (error) {
      console.error("Chat error:", error)

      setMessages((previousMessages) => [
        ...previousMessages,
        {
          type: "assistant",
          text:
  error.message === "You are not logged in."
    ? "Please login before using the AI Academic Assistant."
    : error.message || "Something went wrong. Please try again.",
          sources: []
        }
      ])
    } finally {
      setIsLoading(false)
    }
  }

  const activeConversation = conversations.find(
    (c) => c.conversation_id === activeConversationId
  )

  return (
    <main className="max-w-6xl mx-auto px-3 sm:px-6 py-5 sm:py-8">

      <div className="flex items-center justify-between mb-6">
        <button
          onClick={() => setScreen("home")}
          className="text-sm text-slate hover:text-ink"
        >
          ← Back to Home
        </button>

        {/* History toggle, only visible on small screens */}
        <button
          onClick={() => setSidebarOpen(!sidebarOpen)}
          className="md:hidden inline-flex items-center gap-2 text-sm text-ink border border-line rounded-lg px-3 py-2 bg-white"
        >
          <History className="w-4 h-4" />
          History
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-[240px_minmax(0,1fr)] gap-4 sm:gap-6">

        {/* History panel */}
        <aside
          className={`${sidebarOpen ? "flex" : "hidden"} md:flex flex-col bg-white border border-line rounded-lg overflow-hidden md:h-[min(740px,calc(100dvh-170px))] md:min-h-[500px]`}
        >
          <div className="p-4 border-b border-line">
            <button
              onClick={startNewChat}
              disabled={isLoading || chatLoading}
              className="w-full inline-flex items-center justify-center gap-2 bg-ink text-paper px-4 py-2.5 rounded-md font-medium hover:bg-ink/90 disabled:opacity-50"
            >
              <Plus className="w-4 h-4" />
              New chat
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-2 max-h-[320px] md:max-h-none">
            <p className="px-3 pt-2 pb-1 text-xs font-mono text-slate uppercase tracking-wide">
              Your chats
            </p>

            {listLoading && (
              <p className="px-3 py-2 text-sm text-slate">Loading…</p>
            )}

            {!listLoading && conversations.length === 0 && (
              <p className="px-3 py-2 text-sm text-slate">
                No chats yet. Ask your first question to start one.
              </p>
            )}

            {conversations.map((conversation) => {
              const isActive =
                conversation.conversation_id === activeConversationId

              return (
                <button
                  key={conversation.conversation_id}
                  onClick={() => openConversation(conversation.conversation_id)}
                  disabled={isLoading || chatLoading}
                  className={
                    isActive
                      ? "w-full flex items-center gap-2 text-left px-3 py-2.5 rounded-md bg-paper border-l-2 border-teal text-ink text-sm"
                      : "w-full flex items-center gap-2 text-left px-3 py-2.5 rounded-md text-slate text-sm hover:bg-paper hover:text-ink disabled:opacity-50"
                  }
                >
                  <MessageSquare className="w-4 h-4 shrink-0" />
                  <span className="truncate">{conversation.title}</span>
                </button>
              )
            })}
          </div>
        </aside>

        {/* Chat window */}
        <section className="bg-white border border-line rounded-lg overflow-hidden flex min-w-0 flex-col h-[min(740px,calc(100dvh-150px))] min-h-[500px]">

          <div className="px-4 sm:px-6 py-4 border-b border-line">
            <h2 className="font-display text-2xl text-ink">
              AI Academic Assistant
            </h2>
            <p className="text-xs text-slate mt-1 truncate">
              {activeConversation ? activeConversation.title : "New chat"}
            </p>
          </div>

          {/* Messages */}
          <div
            ref={chatContainerRef}
            className="flex-1 min-h-0 px-4 sm:px-6 py-5 space-y-5 overflow-y-auto" role="log" aria-label="Chat messages" aria-live="polite"
          >
            {chatLoading && (
              <p className="text-sm text-slate">Loading chat…</p>
            )}

            {!chatLoading &&
              messages.map((message, index) => (
                <div
                  key={index}
                  className={
                    message.type === "user"
                      ? "flex justify-end"
                      : "flex justify-start"
                  }
                >
                  <div
                    className={
                      message.type === "user"
                        ? "max-w-[90%] sm:max-w-[80%] min-w-0 break-words bg-ink text-paper px-4 py-3 rounded-lg rounded-br-sm"
                        : "w-full sm:max-w-[94%] min-w-0 bg-paper border-l-2 border-teal px-4 py-3 rounded-r-lg"
                    }
                  >
                    {message.type === "user" ? (
                      <p className="whitespace-pre-wrap text-sm text-paper">{message.text}</p>
                    ) : (
                      <>
                        <FormattedAnswer text={message.text} />
                        {message !== WELCOME_MESSAGE && <AnswerDetails key={message.text} message={message} />}
                      </>
                    )}

                  </div>
                </div>
              ))}

            {isLoading && (
              <div className="flex justify-start">
                <div className="bg-paper border-l-2 border-line px-4 py-3 rounded-r-lg">
                  <p role="status" className="flex items-center gap-2 text-slate text-sm"><LoaderCircle className="w-4 h-4 animate-spin text-teal" />{allowGemini ? "Searching syllabus and preparing an AI answer…" : "Searching the GTU syllabus…"}</p>
                </div>
              </div>
            )}
          </div>

          {/* Suggested questions: only on an empty new chat */}
          {messages.length <= 1 && !chatLoading && (
            <div className="px-4 sm:px-6 flex flex-wrap gap-2 pb-3">
              {[
                "What can you do?",
                "Explain virtualization in Cloud Computing.",
                "Explain Design Thinking in AI Product Design."
              ].map((suggestion, index) => (
                <button
                  key={index}
                  onClick={() => setQuestion(suggestion)}
                  className="text-sm bg-paper border border-line text-slate px-3 py-1.5 rounded-full hover:border-teal hover:text-teal"
                >
                  {suggestion}
                </button>
              ))}
            </div>
          )}

          {hasAI && (
            <div className="mx-4 sm:mx-6 mb-3 rounded-lg border border-line bg-paper p-2.5 text-xs text-slate">
              <div className="grid grid-cols-2 gap-1 rounded-md bg-white p-1 ring-1 ring-line" role="group" aria-label="Answer mode">
                <button type="button" aria-pressed={!allowGemini} disabled={isLoading || chatLoading} onClick={() => setAllowGemini(false)} className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-2 font-medium focus-visible:outline-2 focus-visible:outline-teal ${!allowGemini ? "bg-ink text-paper" : "text-slate hover:text-ink"}`}><BookOpen className="w-3.5 h-3.5" /> Syllabus search</button>
                <button type="button" aria-pressed={allowGemini} disabled={isLoading || chatLoading} onClick={() => setAllowGemini(true)} className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-2 font-medium focus-visible:outline-2 focus-visible:outline-teal ${allowGemini ? "bg-ink text-paper" : "text-slate hover:text-ink"}`}><Sparkles className="w-3.5 h-3.5" /> Ask Gemini</button>
              </div>
              <p className="mt-2 leading-relaxed">{allowGemini ? "Your current question and matching syllabus text will be sent to Google Gemini. Avoid personal details." : "Search GTU syllabus content. Select Ask Gemini to send your question and matching syllabus text to Google for an AI explanation."}</p>
            </div>
          )}
          {/* Input */}
          <div className="px-4 sm:px-6 pb-4 sm:pb-5 flex gap-2">
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  askQuestion()
                }
              }}
              placeholder="Ask a GTU syllabus question…"
              aria-label="Ask a GTU syllabus question"
              className="flex-1 min-w-0 border border-line rounded-md px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-teal/40 focus:border-teal"
            />

            <button
              onClick={askQuestion}
              disabled={isLoading || chatLoading || !question.trim()}
              className="bg-ink text-paper px-4 sm:px-6 py-2.5 rounded-md font-medium hover:bg-ink/90 disabled:opacity-50"
            >
              {isLoading ? "..." : "Ask"}
            </button>
          </div>

        </section>
      </div>

    </main>
  )
}

export default AIAssistant