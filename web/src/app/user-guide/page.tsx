import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import { QditLogo } from "@/components/brand/qdit-mark";
import { IconLegend } from "@/components/icon-legend";
import { ThemeToggle } from "@/components/theme-toggle";
import { ICON, type IconName } from "@/lib/icons";

/**
 * The public user guide.
 *
 * A static, account-free page — it lives outside the `(app)` route group, like
 * the landing page and the public proof page, so a first-time reader can open it
 * before they own a wallet. It is a server component: nothing here is
 * interactive, so there is no reason to ship it as client code.
 *
 * ---------------------------------------------------------------------------
 * WHY THE PROSE READS PLAINER THAN THE REST OF THE APP
 * ---------------------------------------------------------------------------
 * Every user-facing sentence below is written in a plain, simplified style:
 * short sentences, one instruction each, the imperative and the active voice,
 * present tense, and one word for one thing. The audience is a builder
 * who may not read English as a first language and who has a wallet prompt open
 * in another window. Plain is the point, not a shortfall.
 *
 * The steps name real controls only. Every button, screen and label quoted here
 * is one that exists in the product: the next-step buttons on a milestone's
 * page ("Submit for approval", "Anchor proof on chain", "Approve", "Reject",
 * "Approve on chain"), the row-menu items,
 * the anchor dialog's two buttons, the public link's copy and open buttons,
 * the mobile tab bar, and the wallet page. Where a detail could not be
 * confirmed, the instruction stays general and correct rather than inventing a
 * screen.
 *
 * ---------------------------------------------------------------------------
 * THE LONG-FORM HOME FOR WHAT THE APP NO LONGER PRINTS (QDIT-34)
 * ---------------------------------------------------------------------------
 * The app now puts its explanations behind ⓘ bubbles and lets a glyph stand in
 * for its word on repeated controls (spec §Iconography, amended). This page is
 * where those explanations are written out in full: how to find your way on a
 * phone and on a desktop, how to read a bubble or a disabled control, what is
 * on a milestone's page, and a legend of every concept glyph.
 */

export const metadata: Metadata = {
  title: "User guide",
  description:
    "A step-by-step guide to qdit: sign in with a Stellar wallet, run a project, and anchor each milestone's proof on the ledger.",
};

/**
 * A single procedure step. A plain node is one instruction. The object form adds
 * an optional condition, which is shown *before* the instruction it applies to.
 */
type Step = ReactNode | { before: ReactNode; do: ReactNode };

/**
 * A labelled part of a screen, for sections that describe rather than
 * instruct. Rendered as a definition list: label and icon, then the text.
 */
type Part = { label: string; icon?: IconName; text: ReactNode };

/** How the contents list is grouped, in reading order. */
const GROUPS = ["Setup", "Daily work", "Sharing and wallet", "Hackathons", "Reference"] as const;

type Section = {
  id: string;
  group: (typeof GROUPS)[number];
  icon: IconName;
  title: string;
  /** Descriptive lead. Keep to at most 25 words per sentence. */
  lead: ReactNode;
  /** A condition or a warning for the whole procedure, shown before the steps. */
  warn?: ReactNode;
  /** The numbered procedure. Optional for a section that only describes. */
  steps?: Step[];
  /** A small label above `parts`, when steps come first. */
  partsLabel?: string;
  /** What is where, after the steps. */
  parts?: Part[];
  /** A closing note, for reference detail that is not itself an instruction. */
  note?: ReactNode;
};

const SECTIONS: Section[] = [
  {
    id: "before-you-start",
    group: "Setup",
    icon: "ready",
    title: "1. Before you start",
    lead: (
      <>
        You need a few things before you sign in. qdit runs on two networks.
        Testnet uses free test XLM. Mainnet uses real XLM.
      </>
    ),
    steps: [
      <>
        Use a desktop browser to sign in for the first time. The Varial wallet
        does not run on most phones.
      </>,
      <>
        Install the <strong>Varial</strong> extension. Varial was called
        Freighter before. It is a browser extension that holds your Stellar
        account.
      </>,
      <>Create a Stellar account in the Varial extension.</>,
      {
        before: <>You pay a small network fee for each on-chain action.</>,
        do: <>Fund your account with XLM.</>,
      },
      <>Set the Varial extension to the same network as qdit.</>,
    ],
    note: (
      <>
        On testnet you can fund an account for free. qdit offers a{" "}
        <strong>Fund it with Friendbot</strong> button when your account has no
        XLM.
      </>
    ),
  },
  {
    id: "sign-in",
    group: "Setup",
    icon: "wallet",
    title: "2. Sign in with your wallet",
    lead: <>qdit uses your wallet as your identity. You do not type a password to sign in.</>,
    warn: (
      <>
        Set the Varial extension to the same network as qdit. A wrong network
        stops the sign-in.
      </>
    ),
    steps: [
      <>Open the qdit home page.</>,
      <>
        Click <strong>Connect wallet</strong>.
      </>,
      <>Choose Varial in the wallet list.</>,
      <>Approve the connection in the Varial extension.</>,
      <>
        Sign the sign-in request in the Varial extension. This request is free
        and never reaches the network.
      </>,
      {
        before: <>A wallet that is new to qdit has no account yet.</>,
        do: <>Fill in the short form: a username, an email, and a password.</>,
      },
      <>Wait for the dashboard to open.</>,
    ],
    note: (
      <>
        The email and password are your way back in if you lose the wallet. You
        can also use them to sign in on a phone. On-chain actions still need the
        wallet.
      </>
    ),
  },
  {
    id: "find-your-way",
    group: "Setup",
    icon: "dashboard",
    title: "3. Find your way around",
    lead: (
      <>
        qdit has two places: the workspace, which covers all your projects, and
        one project. The navigation follows the place you are in.
      </>
    ),
    parts: [
      {
        label: "On a desktop",
        text: (
          <>
            Use the sidebar on the left. At the top, choose a project in the
            project switcher. Inside a project, the sidebar lists{" "}
            <strong>Overview</strong>, <strong>Board</strong>,{" "}
            <strong>Milestones</strong>, <strong>Deployments</strong>,{" "}
            <strong>Proofs</strong>, and <strong>Members</strong>. Below them are{" "}
            <strong>Dashboard</strong> and <strong>Projects</strong>. The lists
            that cover all your projects, such as the{" "}
            <strong>Proof registry</strong>, are under{" "}
            <strong>Across projects</strong>. <strong>Wallet</strong> and{" "}
            <strong>Settings</strong> are at the bottom.
          </>
        ),
      },
      {
        label: "On a phone",
        text: (
          <>
            Use the tab bar at the bottom of the screen. In the workspace it shows{" "}
            <strong>Dashboard</strong>, <strong>Projects</strong>,{" "}
            <strong>Tasks</strong>, <strong>Milestones</strong>, and{" "}
            <strong>More</strong>. Inside a project it shows{" "}
            <strong>Overview</strong>, <strong>Board</strong>,{" "}
            <strong>Milestones</strong>, <strong>Proofs</strong>, and{" "}
            <strong>More</strong>. Tap <strong>More</strong> for every other
            page, the project switcher, and help. A narrow browser window on a
            desktop shows the tab bar too.
          </>
        ),
      },
      {
        label: "Help",
        text: (
          <>
            On a desktop, open the account menu: your initials, top right. It
            links to <strong>Settings</strong>, the <strong>User guide</strong>,
            and the <strong>API docs</strong>. On a phone, the same links are
            under <strong>More</strong>.
          </>
        ),
      },
      {
        label: "Notifications",
        text: (
          <>
            Click the bell at the top of the screen. A notification about a
            milestone opens that milestone&apos;s page.
          </>
        ),
      },
    ],
  },
  {
    id: "hints",
    group: "Setup",
    icon: "info",
    title: "4. Read icons, ⓘ bubbles, and greyed-out buttons",
    lead: (
      <>
        qdit prints little text on screen. A tooltip or a bubble holds the rest.
        This guide holds the long version.
      </>
    ),
    parts: [
      {
        label: "Icon buttons",
        icon: "share",
        text: (
          <>
            Some buttons show an icon and no word, such as the share icon on a
            milestone row. To read the name, point at the button, move to it with
            the Tab key, or tap it. The{" "}
            <Link href="#icons" className="underline underline-offset-2 hover:text-foreground">
              icon legend
            </Link>{" "}
            at the end of this guide lists every icon.
          </>
        ),
      },
      {
        label: "ⓘ bubbles",
        icon: "info",
        text: (
          <>
            An ⓘ beside a page title or a heading opens an explanation. Click or
            tap it. Press Escape or click outside to close it.
          </>
        ),
      },
      {
        label: "Greyed-out buttons",
        text: (
          <>
            A greyed-out button is one you cannot use yet. Point at it, move to
            it with the Tab key, or tap it to read why. Often the reason has a
            link to the place that fixes it.
          </>
        ),
      },
    ],
    note: (
      <>
        Examples: <strong>Anchor proof on chain</strong> is greyed out until the
        project is registered, and its reason links to the project overview.{" "}
        <strong>Certificate</strong> is greyed out until the milestone is
        anchored. A viewer sees the create buttons greyed out. An admin cannot
        edit the owner&apos;s row or their own row on the Members page.
      </>
    ),
  },
  {
    id: "create-a-project",
    group: "Daily work",
    icon: "project",
    title: "5. Create a project",
    lead: <>A project holds your tasks, milestones, and proof trail. You register it on the network once.</>,
    steps: [
      <>
        Open the <strong>Projects</strong> page.
      </>,
      <>
        Click <strong>New project</strong>.
      </>,
      <>Type a name for the project.</>,
      <>
        Open <strong>More details</strong> to check the URL slug. qdit fills it
        in from the name. You can edit it before you save.
      </>,
      {
        before: <>The wallet you sign with becomes the only wallet that can approve or reject this project&apos;s milestones.</>,
        do: (
          <>
            Click <strong>Create project</strong>. qdit waits for your wallet. If
            no wallet is connected, choose one in the dialog.
          </>
        ),
      },
      <>
        Confirm the registration in the Varial extension. The project is
        created once you confirm, and <strong>Project created</strong> appears.
      </>,
    ],
    note: (
      <>
        Registering is what lets you anchor milestones. Choose the wallet you
        intend to keep. If you close the chooser or the prompt, nothing is created: try again,
        or click <strong>Create without registering</strong> and register later
        with <strong>Register on chain</strong> on the project overview.
      </>
    ),
  },
  {
    id: "invite-your-team",
    group: "Daily work",
    icon: "members",
    title: "6. Invite your team",
    lead: <>You can invite someone before they have a qdit account.</>,
    warn: (
      <>
        Only the project&apos;s owner or an admin can invite. Anyone who has an
        invite link can join with it, once. Send it only to the person it is for.
      </>
    ),
    steps: [
      <>
        Open the project&apos;s <strong>Members</strong> page.
      </>,
      <>
        Click <strong>Add member</strong>.
      </>,
      <>Type the person&apos;s email address. Choose their role.</>,
      <>
        Click <strong>Add member</strong> again. qdit shows the invite link, and
        says if it also emailed it.
      </>,
      <>
        If qdit did not email it, click <strong>Copy</strong> and send the link
        to the person yourself.
      </>,
      <>
        The person opens the link, signs in or makes an account, and clicks{" "}
        <strong>Join the project</strong>.
      </>,
    ],
    note: (
      <>
        People who have not joined yet are under <strong>Waiting to join</strong>.
        There you can send an invite again or cancel it. Sending it again makes a
        new link, and the old one stops working. An invite lasts 14 days. To add
        someone who has an account at once, type their username or wallet address.
      </>
    ),
  },
  {
    id: "board",
    group: "Daily work",
    icon: "board",
    title: "7. Add tasks and move them on the board",
    lead: <>The board shows your tasks in three columns: Todo, In Progress, and Done.</>,
    warn: (
      <>
        A viewer cannot create tasks. If <strong>New task</strong> is greyed out,
        ask a project admin for the member role.
      </>
    ),
    steps: [
      <>
        Open the project <strong>Board</strong> page.
      </>,
      <>
        Click <strong>New task</strong>.
      </>,
      <>Type a title for the task.</>,
      <>
        Set a priority, an assignee, or a milestone. Each field is optional. The
        assignee list shows only this project&apos;s members, and removing someone
        from the project unassigns their tasks in it.
      </>,
      <>
        Click <strong>Create task</strong>.
      </>,
      <>Drag a task card to another column to change its state.</>,
    ],
    note: (
      <>
        A task row anywhere in qdit, such as on a milestone&apos;s page, opens
        that task&apos;s panel on the board.
      </>
    ),
  },
  {
    id: "create-a-milestone",
    group: "Daily work",
    icon: "milestone",
    title: "8. Create a milestone",
    lead: <>A milestone groups tasks into one result. You submit and prove a milestone, not a single task.</>,
    steps: [
      <>
        Open the project <strong>Milestones</strong> page.
      </>,
      <>
        Click <strong>New milestone</strong>.
      </>,
      <>Type a title for the milestone.</>,
      <>Add a description or a due date. Both fields are optional.</>,
      <>
        Click <strong>Create milestone</strong>.
      </>,
      <>Open the board and set the milestone on the tasks that belong to it.</>,
    ],
  },
  {
    id: "milestone-page",
    group: "Daily work",
    icon: "milestone",
    title: "9. Open a milestone's page",
    lead: (
      <>
        Every milestone has its own page. It holds everything about the
        milestone in one place.
      </>
    ),
    steps: [
      <>
        Click a milestone row. Every milestone row opens its page: on the
        dashboard, on the project overview, and on both milestone lists.
      </>,
      <>Or click a notification about the milestone.</>,
    ],
    partsLabel: "On the page",
    parts: [
      {
        label: "Header",
        icon: "milestone",
        text: <>The title, the status, and the actions menu (⋯).</>,
      },
      {
        label: "Next step",
        text: (
          <>
            One line under the header. It says what happens next and has the
            button for it: <strong>Submit for approval</strong>,{" "}
            <strong>Anchor proof</strong>, <strong>Approve</strong>,{" "}
            <strong>Reject</strong>, or <strong>Approve on chain</strong>. You
            see only the steps that your role can do.
          </>
        ),
      },
      {
        label: "Progress",
        icon: "task",
        text: <>How many tasks are done, as a count and a percentage, and the due date.</>,
      },
      {
        label: "On chain",
        icon: "anchor",
        text: (
          <>
            Whether the proof is anchored, and on which network. <strong>Changed since anchoring</strong>{" "}
            means the milestone changed after its proof was anchored. If the project is
            not registered, the line links to the project overview.
          </>
        ),
      },
      {
        label: "Public link",
        icon: "public",
        text: (
          <>
            The milestone&apos;s public proof link, with a copy button and an
            open button. If publishing is off, the line says Private and links to
            the setting.
          </>
        ),
      },
      {
        label: "Tasks",
        icon: "task",
        text: <>The tasks in this milestone. A task row opens the task on the board.</>,
      },
      {
        label: "Proof",
        icon: "proof",
        text: (
          <>
            The proof records for this milestone. Click{" "}
            <strong>Record proof</strong> to add one.
          </>
        ),
      },
      {
        label: "History",
        icon: "history",
        text: (
          <>
            Every anchor and decision, oldest first. The anchor mark means the
            entry is on the ledger, and anyone can check it. The person mark
            means the entry is recorded in qdit only.
          </>
        ),
      },
      {
        label: "Certificate",
        icon: "certificate",
        text: (
          <>
            Click <strong>Certificate</strong> beside the History heading to
            download it. It is one file that anyone can check against the ledger
            without qdit. It is greyed out until the milestone is anchored.
          </>
        ),
      },
    ],
  },
  {
    id: "submit-a-milestone",
    group: "Daily work",
    icon: "anchor",
    title: "10. Submit a milestone for approval",
    lead: (
      <>
        Submitting takes two buttons. The first asks for approval. The second
        anchors the proof: it writes a proof hash, a fingerprint of the
        milestone, to the network.
      </>
    ),
    warn: (
      <>
        The project must be registered on the network first. You need XLM to pay
        the network fee.
      </>
    ),
    steps: [
      <>
        Open the milestone&apos;s page. The next step is under the title.
      </>,
      <>
        Click <strong>Submit for approval</strong>. The status becomes
        Submitted.
      </>,
      <>
        Click <strong>Anchor proof</strong>. If no wallet is connected, click{" "}
        <strong>Connect wallet</strong>.
      </>,
      <>Read the network fee that qdit shows. Nothing is sent yet.</>,
      <>
        Click <strong>Sign and anchor</strong>.
      </>,
      <>Sign the transaction in the Varial extension.</>,
      <>
        Wait for the message that the proof is written to the ledger.{" "}
        <strong>View transaction</strong> opens it on the explorer.
      </>,
      {
        before: <>If qdit says <strong>Still confirming</strong>, do not sign again.</>,
        do: (
          <>
            Wait, or click <strong>Check status</strong>.
          </>
        ),
      },
    ],
    note: (
      <>
        The milestone content stays in qdit. Only the hash goes on the network,
        which is what lets someone else check it later. You can also do both
        steps from the milestone&apos;s row on the Milestones page.
      </>
    ),
  },
  {
    id: "approve-or-reject",
    group: "Daily work",
    icon: "awaiting",
    title: "11. Approve or reject a milestone",
    lead: <>Only the project owner can approve or reject a milestone. A member cannot.</>,
    warn: <>Sign an on-chain approval or rejection with the wallet that registered the project.</>,
    steps: [
      <>
        Open the milestone&apos;s page. Its status is Submitted, and the next
        step is under the title.
      </>,
      <>
        Click <strong>Approve</strong> or <strong>Reject</strong>.
      </>,
      {
        before: <>A rejection needs a reason. Whoever submitted the milestone reads it.</>,
        do: <>Type the reason in the dialog.</>,
      },
      <>Confirm the decision. qdit saves it. The reason stays in qdit, not on the ledger.</>,
      {
        before: <>You approved the milestone.</>,
        do: (
          <>
            Click <strong>Approve on chain</strong>, then{" "}
            <strong>Sign approval</strong>.
          </>
        ),
      },
      {
        before: <>You rejected the milestone.</>,
        do: (
          <>
            Click <strong>Reject on chain</strong> under the title, or in the
            actions menu (⋯). Then click <strong>Sign rejection</strong>.
          </>
        ),
      },
      <>Sign the transaction in the Varial extension.</>,
    ],
    note: (
      <>
        An approved milestone is final on the ledger. A rejected milestone can be
        re-submitted. Each decision appears in the milestone&apos;s History.
        Some projects need more than one approval. Each approver signs with
        their own wallet, and the page lists who has signed.
      </>
    ),
  },
  {
    id: "verify-a-proof",
    group: "Sharing and wallet",
    icon: "proof",
    title: "12. Verify a proof on the ledger",
    lead: (
      <>
        Anyone can check a proof against the ledger, with no account. The ledger
        is the public record that the Stellar network keeps. You do not need to
        trust qdit.
      </>
    ),
    steps: [
      <>
        Open the{" "}
        <Link href="/verify" className="underline underline-offset-2 hover:text-foreground">
          Verify a hash
        </Link>{" "}
        page.
      </>,
      <>Paste the transaction hash of the proof. Choose its network.</>,
      <>
        Click <strong>Verify</strong>.
      </>,
      <>
        Read the answer. It shows if the transaction succeeded, when, and which
        account signed it.
      </>,
      <>Click the transaction hash to open it on stellar.expert.</>,
      <>
        Compare the proof hash on the explorer with the one on the
        milestone&apos;s public page. A match confirms the record.
      </>,
    ],
    note: (
      <>
        Signed in, you can also use the <strong>Proof registry</strong> page. It
        has the same check, next to your team&apos;s own records.
      </>
    ),
  },
  {
    id: "publish-and-share",
    group: "Sharing and wallet",
    icon: "public",
    title: "13. Publish a milestone and share the public proof link",
    lead: (
      <>
        A public proof page opens with no account. You send the link to a grant
        reviewer or a client.
      </>
    ),
    steps: [
      <>Open the project overview.</>,
      <>
        Find the <strong>Private proofs</strong> setting. Only an owner or an
        admin can change it.
      </>,
      <>
        Click <strong>Publish proofs</strong>. The setting now reads Public
        proofs. Anyone with a link can open a milestone&apos;s proof.
      </>,
      {
        before: <>Anchor the milestone first, so the public page can show a hash. Until then, the copy buttons are greyed out.</>,
        do: <>Open the milestone&apos;s page.</>,
      },
      <>
        In the <strong>Public link</strong> line, click the copy button. Click the
        open button to see the public page first.
      </>,
      <>Send the link to your reviewer or client.</>,
    ],
    note: (
      <>
        The share icon on a milestone row copies the same link. The public page
        shows the title, status, hashes, and decisions. It never shows tasks,
        descriptions, or member names.
      </>
    ),
  },
  {
    id: "wallet-page",
    group: "Sharing and wallet",
    icon: "wallet",
    title: "14. Use the wallet page",
    lead: <>The wallet page shows your account and lets you send XLM. It reads your balance from the network.</>,
    warn: <>On mainnet you send real XLM. Check the address and the amount before you send.</>,
    steps: [
      <>
        Open the <strong>Wallet</strong> page. On a phone, it is under{" "}
        <strong>More</strong>.
      </>,
      <>Connect your wallet if it is not connected.</>,
      <>Read your XLM balance.</>,
      <>Type the destination address in the Destination field.</>,
      <>Type the amount in the Amount field.</>,
      <>Add a short memo. This field is optional.</>,
      <>
        Click <strong>Send XLM</strong>.
      </>,
      <>Check the amount, the address and the fee. Then click <strong>Send</strong> again.</>,
      <>Sign the transaction in the Varial extension.</>,
      <>Wait for the receipt. qdit shows the transaction hash and the ledger number.</>,
      {
        before: <>If qdit says it is checking whether the payment went through, do not send it again.</>,
        do: (
          <>
            Wait, or click <strong>Check status</strong>.
          </>
        ),
      },
    ],
  },
  {
    id: "hackathon",
    group: "Hackathons",
    icon: "send",
    title: "15. Submit to a hackathon",
    lead: (
      <>
        Your team sends one submission. It holds your qdit project, your doqtri
        notes, your mindmap images, a link to your slides, and a link to your
        mindmap in doqtri.
      </>
    ),
    warn: (
      <>
        Only the project&apos;s owner or an admin can submit. The hackathon page
        shows when submissions close.
      </>
    ),
    steps: [
      <>Create one qdit project for your team. Section 5 shows how.</>,
      <>
        Open the project&apos;s <strong>Members</strong> page. Add each teammate
        with <strong>Add member</strong>. Every team member must be a member of
        the project. Someone with no account yet can be{" "}
        <Link href="#invite-your-team" className="underline underline-offset-2 hover:text-foreground">
          invited by email
        </Link>
        .
      </>,
      <>
        In doqtri, open the global mindmap. Click{" "}
        <strong>Send to qdit hackathon</strong>.
      </>,
      <>
        Save an image of your global mindmap. You can add up to two note maps
        too. Use PNG, JPEG, or WebP, up to 5 MB each.
      </>,
      <>
        Make your slides in Google Slides or PowerPoint (OneDrive or
        SharePoint). Click <strong>Share</strong>. Set access to{" "}
        <strong>Anyone with the link can view</strong>. Copy the link.
      </>,
      <>Open the hackathon page from the link you were given.</>,
      <>
        Click <strong>Add submission to hackathon</strong>.
      </>,
      <>Choose your team project. Type the team name. Tick each team member.</>,
      <>Attach the global mindmap image. Attach note maps if you have them.</>,
      <>Paste the link into <strong>Slides link</strong>.</>,
      <>
        Check <strong>Mindmap link</strong>. It fills itself from your latest
        Send in doqtri. You can paste another mindmap link from doqtri, or
        leave it empty. A link you revoked in doqtri, or one that has expired,
        is not filled in and can&apos;t be submitted.
      </>,
      <>
        Click <strong>Submit</strong>. Your entry shows{" "}
        <strong>Received</strong> under My entry.
      </>,
    ],
    note: (
      <>
        You can submit again until the deadline. Click{" "}
        <strong>Update submission</strong>. The last submission counts. If you
        send from doqtri again, submit again in qdit to include it, along with
        its mindmap link. Click <strong>Open mindmap</strong> on your entry to
        check the link the organisers will open. If it says{" "}
        <strong>Mindmap link revoked or expired</strong>, Send again in doqtri
        and update the submission. Mindmap links stop working 24 hours after
        the results are released. A person
        can be on one team only. Changes you haven&apos;t submitted are kept
        as a draft in this browser, so you can close the dialog and come back.
        Click <strong>Discard draft</strong> to start again from your last
        submission.
      </>
    ),
  },
];

/** The legend's entry in "On this page"; its body is `IconLegend`. */
const LEGEND = {
  id: "icons",
  group: "Reference",
  icon: "guide",
  title: "Icon legend",
} as const satisfies Pick<Section, "id" | "group" | "icon" | "title">;

/**
 * The staff procedure (WP-4.7, QDIT-48), kept apart from SECTIONS so the
 * participant lane's hackathon section and this one never edit the same
 * lines. It renders after every participant section. The guide is public:
 * grading is "the review" here, never more.
 */
const STAFF_SECTIONS: Section[] = [
  {
    id: "hackathon-staff",
    group: "Hackathons",
    icon: "members",
    title: "16. Run a hackathon as staff",
    lead: (
      <>
        Hackathon admins check entries, release the results, and export them.
        Judges score the finalists after release.
      </>
    ),
    warn: (
      <>
        Release cannot be undone. Results stay sealed for everyone until an admin
        releases them, and the button works only after the hackathon closes.
      </>
    ),
    steps: [
      <>
        Add <strong>/admin</strong> to the hackathon page&apos;s address. Only
        the hackathon&apos;s admins can open it.
      </>,
      <>
        Under <strong>Staff</strong>, type a username and choose Admin or Judge.
        Click <strong>Save staff member</strong>.
      </>,
      <>
        Check each entry under <strong>Submissions</strong>. Point at a rule to
        read why it passed or failed. Open an entry and click{" "}
        <strong>Open mindmap</strong> to see the team&apos;s whole mindmap in
        doqtri, when the team sent one. If the team revoked the link, it says{" "}
        <strong>Mindmap link revoked or expired</strong> instead.
      </>,
      <>
        To let a team submit late, click <strong>Late pass</strong>. Set the end
        time in Manila time.
      </>,
      <>
        Click <strong>Export submissions</strong> for a file with each
        team&apos;s name, slides link, mindmap image links, and doqtri mindmap
        link with its status (Live, Revoked or expired, or Unknown). It works
        before and after release. The image links stop working after 7 days, so
        export again for a fresh file. The mindmap links stop working 24 hours
        after you release the results.
      </>,
      <>
        After closing time, wait until the review shows nothing pending or
        running.
      </>,
      <>
        Click <strong>Release grades</strong>. Type the hackathon&apos;s slug.
        Click <strong>Release permanently</strong>.
      </>,
      <>
        Under <strong>Pitch order</strong>, move finalists up or down. Click{" "}
        <strong>Save pitch order</strong>.
      </>,
      <>
        Click <strong>Export results</strong> to download the results for your
        slides.
      </>,
      <>
        Judges add <strong>/judge</strong> to the hackathon page&apos;s address.
        Choose 1 to 5 for each criterion. Click <strong>Save score</strong>.
      </>,
    ],
    note: (
      <>
        Each judge sees only their own scores. The finalists&apos; final order
        follows the judges&apos; mean out of 25.
      </>
    ),
  },
];

/** Every procedure, in reading order. */
const ALL_SECTIONS: Section[] = [...SECTIONS, ...STAFF_SECTIONS];

/** The short path at the top. Each step links to the section with the detail. */
const FIRST_MILESTONE: { id: string; title: string; text: ReactNode }[] = [
  {
    id: "sign-in",
    title: "Sign in",
    text: <>Install the Varial wallet, then connect it in a desktop browser.</>,
  },
  {
    id: "create-a-project",
    title: "Create a project",
    text: <>Confirm the registration in your wallet.</>,
  },
  {
    id: "create-a-milestone",
    title: "Create a milestone",
    text: <>Then open its page. The next step is always under the title.</>,
  },
  {
    id: "submit-a-milestone",
    title: "Submit it",
    text: (
      <>
        Click <strong>Submit for approval</strong>.
      </>
    ),
  },
  {
    id: "submit-a-milestone",
    title: "Anchor the proof",
    text: (
      <>
        Click <strong>Anchor proof</strong> and sign.
      </>
    ),
  },
  {
    id: "approve-or-reject",
    title: "Approve it",
    text: (
      <>
        The project owner clicks <strong>Approve</strong>, then{" "}
        <strong>Approve on chain</strong>.
      </>
    ),
  },
];

/** The words a first-time reader meets in the steps, explained once. */
const TERMS: { term: string; meaning: ReactNode }[] = [
  { term: "wallet", meaning: <>The Varial extension. It holds your Stellar account and signs for you.</> },
  { term: "milestone", meaning: <>A group of tasks that you submit and prove as one result.</> },
  { term: "proof hash", meaning: <>A SHA-256 fingerprint of a milestone. qdit writes it to the network.</> },
  { term: "anchor", meaning: <>To write a proof hash to the Stellar network.</> },
  { term: "ledger", meaning: <>The public record that the Stellar network keeps.</> },
  { term: "fee", meaning: <>A small amount of XLM that you pay for an on-chain action.</> },
  { term: "ⓘ bubble", meaning: <>A small button beside a heading. It opens an explanation.</> },
  { term: "certificate", meaning: <>One file that proves a milestone without qdit.</> },
];

export default function UserGuidePage() {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="mx-auto flex w-full max-w-3xl items-center gap-3 px-4 py-5 sm:px-6 lg:max-w-5xl">
        <Link href="/" className="transition-qdit shrink-0 hover:opacity-80">
          <QditLogo />
        </Link>
        <div className="ml-auto">
          <ThemeToggle />
        </div>
      </header>

      {/* From `lg` the contents list is a sticky column on the left. In the
          markup it stays between the intro and the sections, where a phone
          shows it. */}
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 pb-16 sm:px-6 lg:grid lg:max-w-5xl lg:grid-cols-[14rem_minmax(0,1fr)] lg:grid-rows-[auto_1fr] lg:gap-x-10">
        <div className="lg:col-start-2 lg:row-start-1">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            User guide
          </p>
          <h1 className="mt-1 text-lg font-semibold">How to use qdit</h1>

          <p className="mt-3 text-sm leading-6 text-muted-foreground">
            qdit is a task hub for Stellar teams. You track your work in a project.
            You anchor a proof of each milestone on the Stellar network. Start with
            the short path below. Each step links to the section that explains it.
          </p>

          <section
            aria-labelledby="first-milestone"
            className="surface-primary mt-6 rounded-xl border border-border-strong p-4"
          >
            <h2 id="first-milestone" className="text-base font-semibold">
              Your first milestone
            </h2>
            <ol className="mt-3 list-decimal space-y-2.5 pl-5 text-sm leading-6 marker:text-xs marker:font-medium marker:text-muted-foreground">
              {FIRST_MILESTONE.map(({ id, title, text }) => (
                <li key={title} className="pl-1">
                  <Link
                    href={`#${id}`}
                    className="font-medium underline underline-offset-2 hover:text-foreground"
                  >
                    {title}
                  </Link>
                  . <span className="text-muted-foreground">{text}</span>
                </li>
              ))}
            </ol>
          </section>

          {/* Reference material recedes: the glossary sits on the sunken plane,
              because it is looked up, not read straight through (spec §Visual
              Priority). */}
          <section aria-labelledby="terms" className="well mt-6 rounded-xl border border-border p-4">
            <h2 id="terms" className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              Words in this guide
            </h2>
            <dl className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-2">
              {TERMS.map(({ term, meaning }) => (
                <div key={term} className="text-sm">
                  <dt className="inline font-medium">{term}</dt>{" "}
                  <dd className="inline text-muted-foreground">— {meaning}</dd>
                </div>
              ))}
            </dl>
          </section>
        </div>

        {/* On this page. Plain jump links; hover resolves to the foreground
            rather than the accent, which stays reserved for state. */}
        <nav
          aria-label="On this page"
          className="mt-8 lg:sticky lg:top-6 lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:mt-0 lg:max-h-[calc(100dvh-3rem)] lg:self-start lg:overflow-y-auto"
        >
          <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            On this page
          </h2>
          {GROUPS.map((group) => (
            <div key={group} className="mt-4">
              <h3 className="text-sm font-medium">{group}</h3>
              <ul className="mt-1.5 space-y-1.5 pointer-coarse:space-y-0">
                {[...ALL_SECTIONS, LEGEND]
                  .filter((section) => section.group === group)
                  .map((section) => {
                    const Icon = ICON[section.icon];
                    return (
                      <li key={section.id}>
                        <Link
                          href={`#${section.id}`}
                          className="transition-qdit flex items-start gap-2 text-sm text-muted-foreground hover:text-foreground pointer-coarse:min-h-11 pointer-coarse:py-3"
                        >
                          <Icon className="mt-[3px] size-3.5 shrink-0" aria-hidden />
                          {section.title}
                        </Link>
                      </li>
                    );
                  })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="mt-4 lg:col-start-2 lg:row-start-2">
          <div className="divide-y divide-border">
            {ALL_SECTIONS.map((section) => (
              <Procedure key={section.id} section={section} />
            ))}

            {/* Reference, like the glossary: looked up, not followed, so it has
                no steps — just every concept glyph with its name. */}
            <section id={LEGEND.id} aria-labelledby={`${LEGEND.id}-title`} className="scroll-mt-20 py-8">
              <h2 id={`${LEGEND.id}-title`} className="flex items-center gap-2 text-base font-semibold">
                <ICON.guide className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                {LEGEND.title}
              </h2>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">
                Each icon in qdit means one thing, everywhere it appears. Where an
                icon has no word beside it, its tooltip shows the name below.
              </p>
              <div className="mt-5">
                <IconLegend />
              </div>
              <BackToTop />
            </section>
          </div>

          <p className="mt-10 text-xs text-muted-foreground">
            Ready to start?{" "}
            <Link href="/" className="underline underline-offset-2 hover:text-foreground">
              Open qdit
            </Link>{" "}
            or{" "}
            <Link href="/verify" className="underline underline-offset-2 hover:text-foreground">
              verify a proof
            </Link>
            .
          </p>
        </div>
      </main>
    </div>
  );
}

function Procedure({ section }: { section: Section }) {
  const Icon = ICON[section.icon];

  return (
    <section id={section.id} className="scroll-mt-20 py-8">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        {section.title}
      </h2>

      <p className="mt-2 text-sm leading-6 text-muted-foreground">{section.lead}</p>

      {section.warn ? (
        <p className="mt-3 text-sm leading-6 text-warning">{section.warn}</p>
      ) : null}

      {section.steps ? (
        <ol className="mt-4 list-decimal space-y-2.5 pl-5 text-sm leading-6 marker:text-xs marker:font-medium marker:text-muted-foreground">
          {section.steps.map((step, index) => (
            <li key={index} className="pl-1">
              {isConditional(step) ? (
                <>
                  <span className="text-muted-foreground">{step.before}</span>{" "}
                  {step.do}
                </>
              ) : (
                step
              )}
            </li>
          ))}
        </ol>
      ) : null}

      {section.parts ? (
        <>
          {section.partsLabel ? (
            <h3 className="mt-6 text-xs font-medium tracking-wide text-muted-foreground uppercase">
              {section.partsLabel}
            </h3>
          ) : null}
          {/* Label beside text from `sm` up, stacked on a phone. The label
              column is a fixed rem width and the text column shrinks, so it
              never scrolls sideways. */}
          <dl
            className={`${section.partsLabel ? "mt-3" : "mt-4"} grid gap-x-4 text-sm leading-6 sm:grid-cols-[9.5rem_minmax(0,1fr)] sm:gap-y-3`}
          >
            {section.parts.map((part) => {
              const PartIcon = part.icon ? ICON[part.icon] : null;
              return (
                <div key={part.label} className="contents">
                  <dt className="flex items-center gap-2 font-medium">
                    {PartIcon ? (
                      <PartIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    ) : null}
                    {part.label}
                  </dt>
                  <dd className="mb-3 text-muted-foreground sm:mb-0">{part.text}</dd>
                </div>
              );
            })}
          </dl>
        </>
      ) : null}

      {section.note ? (
        <p className="mt-3 text-sm leading-6 text-muted-foreground">{section.note}</p>
      ) : null}

      <BackToTop />
    </section>
  );
}

/** Only below `lg`, where the contents list is not on screen. */
function BackToTop() {
  return (
    <Link
      href="#top"
      className="transition-qdit mt-3 inline-flex min-h-11 items-center text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground lg:hidden"
    >
      Back to top
    </Link>
  );
}

function isConditional(step: Step): step is { before: ReactNode; do: ReactNode } {
  return typeof step === "object" && step !== null && "do" in step;
}
