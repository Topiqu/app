export default defineEventHandler((event) => deleteArticle(event, event.context.params?.id))
