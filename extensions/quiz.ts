import { Node } from '@tiptap/core'
import { VueNodeViewRenderer } from '@tiptap/vue-3'
import { quizQuestionsAttr, readQuizAttrs } from '~~/shared/utils/polls'

import Quiz from './Quiz.vue'

/**
 * `<div data-type="quiz" data-quiz-id data-title data-questions>`; each question carries its own
 * `pollId`, options with ids and one `correct` flag, and an optional explanation. The single-question
 * format before it parses as a one-question quiz and is written back in the new one.
 */
export default Node.create({
  name: 'quiz',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      id: { default: null },
      quizId: { default: null },
      title: { default: '' },
      questions: { default: [] },
    }
  },
  parseHTML() {
    return [
      {
        tag: 'div[data-type="quiz"]',
        getAttrs: (elm) => {
          const quiz = readQuizAttrs((name) => elm.getAttribute(name))
          return {
            id: elm.getAttribute('data-id') || null,
            quizId: quiz.quizId ?? null,
            title: quiz.title,
            questions: quiz.questions,
          }
        },
      },
    ]
  },
  renderHTML({ HTMLAttributes }) {
    const attrs: Record<string, string> = {
      'data-type': 'quiz',
      'data-questions': quizQuestionsAttr(HTMLAttributes.questions),
    }
    if (HTMLAttributes.id) attrs['data-id'] = HTMLAttributes.id
    if (HTMLAttributes.quizId) attrs['data-quiz-id'] = HTMLAttributes.quizId
    const title = typeof HTMLAttributes.title === 'string' ? HTMLAttributes.title.trim() : ''
    if (title) attrs['data-title'] = title
    return ['div', attrs]
  },
  addNodeView() {
    return VueNodeViewRenderer(Quiz)
  },
})
