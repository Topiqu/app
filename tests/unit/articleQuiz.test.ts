// @vitest-environment nuxt

import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import { enableAutoUnmount } from '@vue/test-utils'
import { createError, getQuery, readBody } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockNuxtImport, mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'

import Quiz from '../../app/components/Article/Quiz.vue'
import Poll from '../../app/components/Article/Poll.vue'

enableAutoUnmount(afterEach)

const mocks = vi.hoisted(() => ({ toast: vi.fn() }))
mockNuxtImport('useToast', () => () => ({ add: mocks.toast }))

type Result = { score: number; total: number; finished: number; lowerShare: number | null }
let open: boolean
let answers: Record<string, string>
let counts: Record<string, number>
let result: Result | null
let failVote = false
const posted: unknown[] = []
const fetched: unknown[] = []

const quiz = {
  quizId: 'z1',
  title: 'Spiders',
  questions: [
    {
      pollId: 'p1',
      question: 'How many legs does a spider have?',
      options: [
        { id: 'o1', label: 'Six' },
        { id: 'o2', label: 'Eight', correct: true },
        { id: 'o3', label: 'Ten' },
      ],
      explanation: 'Arachnids have eight legs.',
    },
    {
      pollId: 'p2',
      question: 'Is a spider an insect?',
      options: [
        { id: 'n1', label: 'Yes' },
        { id: 'n2', label: 'No', correct: true },
      ],
      explanation: '',
    },
  ],
}

registerEndpoint('/api/articles/a1/quiz', {
  method: 'GET',
  handler: (event) => {
    fetched.push(getQuery(event))
    return {
      open,
      questions: quiz.questions.map((q) => ({
        pollId: q.pollId,
        answer: answers[q.pollId] ?? null,
        voteCounts: Object.fromEntries(q.options.map((o) => [o.id, counts[o.id] ?? 0])),
      })),
      result: quiz.questions.every((q) => answers[q.pollId]) ? result : null,
    }
  },
})
registerEndpoint('/api/articles/a1/vote', {
  method: 'POST',
  handler: async (event) => {
    const body = await readBody<{ pollId: string; optionId: string }>(event)
    posted.push(body)
    if (failVote) throw createError({ statusCode: 409, message: 'already voted' })
    answers[body.pollId] = body.optionId
    counts[body.optionId] = (counts[body.optionId] ?? 0) + 1
    const poll = quiz.questions.find((q) => q.pollId === body.pollId)
    const pollCounts = Object.fromEntries((poll?.options ?? []).map((o) => [o.id, counts[o.id] ?? 0]))
    return { pollResult: body.optionId, voteCounts: { ...counts, ...pollCounts } }
  },
})
registerEndpoint('/api/articles/a1/vote', {
  method: 'GET',
  handler: () => ({ pollResult: null, voteCounts: counts, open: true }),
})

beforeEach(() => {
  open = true
  answers = {}
  counts = { o1: 1, o2: 3 }
  result = { score: 1, total: 2, finished: 5, lowerShare: 25 }
  failVote = false
  posted.length = 0
  fetched.length = 0
  vi.clearAllMocks()
})

const i18n = () =>
  createI18n({
    legacy: false,
    locale: 'en',
    missingWarn: false,
    fallbackWarn: false,
    messages: {
      en: {
        articles: {
          quiz: {
            correctShare: '{percent}% correct',
            incorrect: 'Wrong, it is {answer}',
            progress: 'Question {current} of {total}',
            score: '{score} of {total} correct',
            comparison: 'Better than {percent}% of the others',
          },
          votes: 'Votes',
        },
      },
    },
  })

const settle = async () => {
  await nextTick()
  await new Promise((resolve) => setTimeout(resolve, 30))
}

const mountQuiz = async (props: Record<string, unknown> = {}) => {
  const wrapper = await mountSuspended(Quiz, {
    props: { quiz, articleId: 'a1', ...props },
    global: { plugins: [i18n()] },
    // Attached, so focus moves can be asserted.
    attachTo: document.body,
  })
  await settle()
  return wrapper
}

type Wrapper = Awaited<ReturnType<typeof mountQuiz>>
const options = (wrapper: Wrapper) => wrapper.findAll('li button')
const feedback = (wrapper: Wrapper) => wrapper.find('[aria-live="polite"]')
const heading = (wrapper: Wrapper) => wrapper.find('[role="heading"]').text()
const action = (wrapper: Wrapper) => wrapper.findAll('button').find((b) => !b.element.closest('li'))

describe('Article quiz', () => {
  it('takes one question at a time, explains each answer and ends with the score and comparison', async () => {
    const wrapper = await mountQuiz()
    expect(fetched).toEqual([{ quizId: 'z1' }])
    expect(wrapper.text()).toContain('Spiders')
    expect(wrapper.text()).toContain('Question 1 of 2')
    expect(heading(wrapper)).toBe('How many legs does a spider have?')
    expect(feedback(wrapper).text()).toBe('')
    expect(action(wrapper)).toBeUndefined()

    await options(wrapper)[0]!.trigger('click')
    await settle()

    expect(posted).toEqual([{ pollId: 'p1', optionId: 'o1' }])
    expect(options(wrapper)).toHaveLength(0)
    const rows = wrapper.findAll('li').map((li) => li.text())
    // Text marks the answers, so colour is never the only signal.
    expect(rows[0]).toContain('articles.quiz.yourAnswer')
    expect(rows[1]).toContain('articles.quiz.correctAnswer')
    expect(rows[2]).not.toContain('articles.quiz')
    expect(feedback(wrapper).text()).toContain('Wrong, it is Eight')
    expect(feedback(wrapper).text()).toContain('Arachnids have eight legs.')
    // 3 of 5 answers picked the correct option.
    expect(feedback(wrapper).text()).toContain('60% correct')
    expect(action(wrapper)!.text()).toBe('articles.quiz.next')
    // The clicked option is gone, so focus moves on rather than falling to the page.
    expect(document.activeElement).toBe(action(wrapper)!.element)

    await action(wrapper)!.trigger('click')
    await settle()
    expect(wrapper.text()).toContain('Question 2 of 2')
    expect(heading(wrapper)).toBe('Is a spider an insect?')
    expect(document.activeElement?.textContent?.trim()).toBe('Is a spider an insect?')

    await options(wrapper)[1]!.trigger('click')
    await settle()
    expect(feedback(wrapper).text()).toContain('articles.quiz.correct')
    // The last answer fetches the comparison.
    expect(fetched).toHaveLength(2)
    expect(action(wrapper)!.text()).toBe('articles.quiz.showResult')

    await action(wrapper)!.trigger('click')
    await settle()
    expect(heading(wrapper)).toBe('1 of 2 correct')
    expect(wrapper.text()).toContain('Better than 25% of the others')
    expect(wrapper.text()).not.toContain('Question')
  })

  it('resumes at the first unanswered question', async () => {
    answers = { p1: 'o2' }
    const wrapper = await mountQuiz()
    expect(wrapper.text()).toContain('Question 2 of 2')
    expect(options(wrapper)).toHaveLength(2)
  })

  it('shows a reader who answered everything their score on load', async () => {
    answers = { p1: 'o2', p2: 'n2' }
    result = { score: 2, total: 2, finished: 1, lowerShare: null }
    const wrapper = await mountQuiz()
    expect(heading(wrapper)).toBe('2 of 2 correct')
    expect(wrapper.text()).toContain('articles.quiz.firstFinisher')
    expect(options(wrapper)).toHaveLength(0)
  })

  it('takes no answers while the article is not live, but can be browsed', async () => {
    open = false
    const wrapper = await mountQuiz()

    expect(wrapper.text()).toContain('articles.quiz.notOpenYet')
    expect(options(wrapper).every((b) => b.attributes('disabled') !== undefined)).toBe(true)
    await action(wrapper)!.trigger('click')
    await settle()
    expect(heading(wrapper)).toBe('Is a spider an insect?')
    // The last unanswered question leads nowhere: there is no score without answers.
    expect(action(wrapper)).toBeUndefined()
  })

  it('reverts the optimistic answer when the vote is refused', async () => {
    failVote = true
    const wrapper = await mountQuiz()
    await options(wrapper)[1]!.trigger('click')
    await settle()

    expect(options(wrapper)).toHaveLength(3)
    expect(feedback(wrapper).text()).toBe('')
    expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ color: 'error' }))
  })

  it('previews the first question without fetching or voting', async () => {
    const unstamped = {
      title: '',
      questions: quiz.questions.map(({ pollId: _, ...q }) => q),
    }
    const wrapper = await mountQuiz({ quiz: unstamped, articleId: undefined, preview: true })

    expect(fetched).toEqual([])
    expect(wrapper.find('section').attributes('inert')).toBeDefined()
    expect(heading(wrapper)).toBe('How many legs does a spider have?')
    expect(wrapper.text()).toContain('Question 1 of 2')
    await options(wrapper)[0]!.trigger('click')
    await settle()
    expect(posted).toEqual([])
    expect(action(wrapper)).toBeUndefined()
  })
})

describe('Article poll on usePollVotes', () => {
  it('casts a vote and shows the shares', async () => {
    counts = { o1: 1, o2: 3 }
    const wrapper = await mountSuspended(Poll, {
      props: {
        poll: { type: 'poll', pollId: 'p1', question: 'Q', options: quiz.questions[0]!.options },
        articleId: 'a1',
      },
      global: { plugins: [i18n()] },
    })
    await settle()
    await wrapper.findAll('button')[0]!.trigger('click')
    await settle()

    expect(posted).toEqual([{ pollId: 'p1', optionId: 'o1' }])
    expect(wrapper.text()).toContain('40%')
    expect(wrapper.text()).toContain('5 votes')
  })
})
