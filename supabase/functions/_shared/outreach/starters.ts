import type { Copy, Group, Template } from "./types.ts";

// The renderer adds the sender's full identity, postal address and signed unsubscribe link.
function email(subject: string, ...paragraphs: string[]): Copy {
  return { subject, body: ["Hi {name},", ...paragraphs, "Thanks,\nHoward"].join("\n\n") };
}

const sequences: Record<Group, Copy[]> = {
  talks: [
    email(
      "A 20-minute talk on what your stocks earned",
      "Most investors can tell you what their portfolio is worth. Far fewer can tell you their share of the profits those businesses earned last year.",
      "I’d love to lead a 20-minute session where your audience works that out for a sample portfolio. I’d use Stock Owner Report to show how those earnings differ from dividends and changes in share price.",
      "Would you like me to send a three-point outline?"
    ),
    email(
      "A three-stock exercise for your audience",
      "Here’s the exercise I’d open with. I’d show three stocks, hide their names and ask which one contributed the most to the portfolio’s earnings.",
      "We’d work it out together, then compare the answer with the largest holding by market value. Nobody needs to share their own investments.",
      "Would that format work for an upcoming meeting or webinar?"
    ),
    email(
      "Who plans your investing sessions?",
      "I’ll leave the portfolio workshop idea here. I can adapt it to a short guest segment with time for audience questions.",
      "If someone else books speakers, could you point me to the right person?"
    ),
  ],
  ria: [
    email(
      "A client review beyond the account balance",
      "A client’s account can be down for the year while the businesses they own are earning more. That gap can be hard to explain with a performance chart alone.",
      "I’m building Stock Owner Report, an educational tool that shows a shareholder’s portion of company earnings, assets and liabilities. I’d like to explore a client education partnership with an advisory firm.",
      "Would you be open to a 15-minute walkthrough using a sample portfolio?"
    ),
    email(
      "An example for a client conversation",
      "Imagine two equally sized stock positions. One accounts for three times as much of the portfolio’s earnings as the other.",
      "That’s the kind of comparison I’d like to explore with advisers using Stock Owner Report. We can work entirely with sample holdings.",
      "Would it be useful if I sent a sample report for your team to critique?"
    ),
    email(
      "A small client education pilot",
      "My idea for a first step is a working session with one adviser. We’d review a fictional portfolio together and identify which parts of the report would help explain business ownership to clients.",
      "Who on your team would be the best person to ask about a pilot?"
    ),
  ],
  investors: [
    email(
      "Stock Owner Report and early-stage fintech",
      "A brokerage statement tells you what your stocks are worth. It takes more work to see how much profit the underlying businesses earned on your behalf.",
      "I’m building Stock Owner Report to answer that second question for individual investors. I’m looking to connect with people who invest in early-stage fintech companies.",
      "Would you be interested in a short overview of the company?"
    ),
    email(
      "What a Stock Owner Report shows",
      "One question behind Stock Owner Report is whether the largest holding in a portfolio also contributes the most earnings. A sample report makes that comparison visible across the businesses an investor owns.",
      "Would a 15-minute product demo help you assess whether the company fits your investment interests?"
    ),
    email(
      "Is Stock Owner Report a fit?",
      "I’ll close the loop on Stock Owner Report. We’re focused on helping individual investors understand the businesses behind their stock holdings.",
      "Is this an area you’re currently considering for new investments? A quick yes or no would help."
    ),
  ],
  out_of_scope: [],
};

export function starterTemplates(group: Group): Template[] {
  return Array.from({ length: 3 }, (_, i) => {
    const copy = sequences[group][i];
    return copy ? { version: 0, draft: { ...copy } } : { version: 0 };
  });
}
