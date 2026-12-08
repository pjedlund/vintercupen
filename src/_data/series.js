// How the series standings are counted. `seasons.js` reads these; the pages show `provisional` as a notice.
export default {
  // ⚠ Open question for Björn: all stages added up, or only the best few? 'all' adds up every stage; a number such as 5 counts each runner's best five.
  stagesCounted: 'all',

  // true while the counting rule is unconfirmed; the season page then says the standings are provisional.
  provisional: true,

  // Main classes, in the order the season page lists them. Each carries the runner's points for the day.
  mainClasses: ['D16', 'D17', 'D45', 'H16', 'H17', 'H45'],

  // Courses (loops), in the order the stage page shows them. Each carries a time and points per loop.
  courses: ['Vitgul', 'Bana A', 'Bana B', 'Bana C', 'Bana D']
};
