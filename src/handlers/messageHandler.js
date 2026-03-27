export function registerMessageHandler(client, activityService, interactiveChatService, keepAliveService, logger) {
  client.on("messageCreate", async (message) => {
    // Try keep-alive text challenge first
    if (keepAliveService) {
      const ka = await keepAliveService.handleTextResponse(message);
      if (ka.handled) return;
    }

    const interactive = await interactiveChatService.handleMessage(message);
    if (interactive.handled) {
      return;
    }

    const result = activityService.maybeAwardMessageTicket(message);
    if (result.applied) {
      logger.debug("Message ticket credit", { userId: message.author.id, messageId: message.id });
    }
  });
}
