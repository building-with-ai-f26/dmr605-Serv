# Sponsor Memo: Serv

**From:** D (`@dav-ro-11`) · [Live app](https://dmr605-serv.onrender.com) · [Product Page](https://building-with-ai-f26.github.io/dmr605-Serv/)

## My call: pause

I'm pausing Serv. The AI is not the reason. It does its narrow job well enough: it reads the tenant's message, and code sets the price and picks the pro. Claude Opus gave a sensible answer on all 7 real test messages. That's a smoke test, not a full eval, but nothing in it points to the model as the problem.

What isn't ready is everything around it. What Serv rests on, that a small landlord will let us pick the pro and the price, has never been tested: as of Dec 7, no real owner has tapped Approve. Real usage is 9 visitors and 14 reports (PostHog, Nov 24 to Dec 2). The next step is a live trial, and I shouldn't start one yet.

## Why pause, not continue or kill

- **Guardrails I don't have yet.** A live trial sends a pro into a tenant's home. First I need to know what I'm liable for, which jobs need a licensed pro, and whether a flat monthly plan is a service contract under NY Insurance Law Article 79. My safety rules (no AI pricing, "call 911" for gas) cover software, not a bad repair.
- **People I don't have yet.** I have no licensed pros who've agreed to a set price, and no owners signed up. No model fixes that.
- **Time.** I've spent about 17 hours over six weeks, mostly directing an agent. Running a trial means answering reports every day, and I can't do that right now. [D: one line on why, e.g. coursework or other work.]
- **The name.** "Serv" is a registered trademark for contractor software, so this comes back under Sully, my company, not as Serv.

It isn't a kill: nothing I've seen says the bet is wrong, and it's cheap to test once those pieces exist.

## What pausing looks like

The live app stays up on free plans, behind the $10 hard cap on AI spend, so holding it costs about $0 a month. I'm not building anything new. When I pick it back up, the repair flow moves into Sully's platform.

## What would make me resume

1. A lawyer answers the liability, licensing and Article 79 questions. An intro from you would help most here.
2. At least 3 licensed pros (plumber, electrician, handyman) agree to work at my set prices, after a licensed master plumber checks my 20 hand-set prices.
3. At least 5 Queens owners agree to try it (an intro to a small-landlord group would help). [D: names?]
4. I can give it [D: hours] a week.

Once all four are true, I'd run a 90-day trial with 10 owners. It would cost about $105 in fixed costs (Claude Pro $60, an always-on Render server $21, a Twilio number about $3.50, and $20 of capped Opus 5.5 credit) plus about 15 cents of AI and texts per job. **Kill line, set now:** if fewer than 3 of 10 owners approve a real job without asking to pick the pro, I stop for good.
