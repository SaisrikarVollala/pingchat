import { useChatStore } from "../store/useChatStore";
import Sidebar from "../components/Sidebar";
import NoChatSelected from "../components/skeletons/NoChatSelected";
import ChatContainer from "../components/ChatContainer";

const HomePage = () => {
  const { currentChat } = useChatStore();

  return (
    <div className="h-dvh flex bg-base-200 overflow-hidden">
      {/* Sidebar - Hidden on mobile when chat is selected */}
      <div
        className={`${currentChat ? "hidden md:flex" : "flex"} w-full md:w-auto shrink-0 min-h-0`}
      >
        <Sidebar />
      </div>

      {/* Chat Container - Hidden on mobile when no chat selected */}
      <div className={`${currentChat ? "flex" : "hidden md:flex"} flex-1 min-w-0 min-h-0`}>
        {!currentChat ? <NoChatSelected /> : <ChatContainer />}
      </div>
    </div>
  );
};

export default HomePage;
