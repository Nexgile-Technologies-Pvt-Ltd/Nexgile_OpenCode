/** A made-up Salesforce project of a shop, the vendor's notes for two made-up releases, and what they do to it. Nothing here is real. */
const F = 'force-app/main/default'
const meta = (root: string, body = '') => `<?xml version="1.0" encoding="UTF-8"?>\n<${root} xmlns="http://soap.sforce.com/2006/04/metadata">\n${body}\n</${root}>\n`
const apex = (name: string, code: string, version = '61.0') => ({ [`${F}/classes/${name}.cls`]: code, [`${F}/classes/${name}.cls-meta.xml`]: meta('ApexClass', `<apiVersion>${version}</apiVersion>\n<status>Active</status>`) })

export const ORG_FILES: Record<string, string> = {
  'README.md': '# The shop\n',
  'sfdx-project.json': '{ "packageDirectories": [{ "path": "force-app", "default": true }], "sourceApiVersion": "61.0" }\n',
  // the two that post to the feed
  ...apex(
    'OrderFeed',
    `public with sharing class OrderFeed {
  // tells the team that an order waits
  public static void tell(Id orderId, String text) {
    ConnectApi.ChatterFeeds.postFeedElement(Network.getNetworkId(), orderId, ConnectApi.FeedElementType.FeedItem, text);
  }
}
`,
  ),
  [`${F}/triggers/CaseTrigger.trigger`]: `trigger CaseTrigger on Case (after insert) {
  for (Case c : Trigger.new) {
    ConnectApi.ChatterFeeds.postFeedElement(null, c.Id, ConnectApi.FeedElementType.FeedItem, 'A new case');
  }
}
`,
  [`${F}/triggers/CaseTrigger.trigger-meta.xml`]: meta('ApexTrigger', '<apiVersion>58.0</apiVersion>\n<status>Active</status>'),
  // reads feeds with a method of the same class that stays
  ...apex(
    'FeedReader',
    `public with sharing class FeedReader {
  public static Object recent(Id recordId) {
    return ConnectApi.ChatterFeeds.getFeedElementsFromFeed(null, ConnectApi.FeedType.Record, recordId);
  }
}
`,
  ),
  ...apex(
    'DiscountRules',
    `public with sharing class DiscountRules {
  // an order above the limit waits for a manager
  public static Boolean needsManager(Order__c o) {
    return o.Discount__c > 20;
  }
}
`,
    '29.0',
  ),
  ...apex(
    'WarehouseSync',
    `public with sharing class WarehouseSync {
  public static HttpRequest request(String host) {
    HttpRequest r = new HttpRequest();
    r.setEndpoint(host + '/services/data/v30.0/sobjects/Order__c');
    return r;
  }
}
`,
  ),
  [`${F}/objects/Order__c/Order__c.object-meta.xml`]: meta('CustomObject', '<label>Order</label>'),
  [`${F}/objects/Order__c/fields/Discount__c.field-meta.xml`]: meta('CustomField', '<fullName>Discount__c</fullName>\n<type>Percent</type>'),
  [`${F}/flows/Order_Approval.flow-meta.xml`]: meta('Flow', '<apiVersion>60.0</apiVersion>\n<processType>AutoLaunchedFlow</processType>'),
  [`${F}/lwc/orderTile/orderTile.html`]: '<template>\n  <lightning-file-upload label="Scan"></lightning-file-upload>\n</template>\n',
  [`${F}/lwc/orderTile/orderTile.js`]: "import { LightningElement } from 'lwc';\nexport default class OrderTile extends LightningElement {}\n",
  [`${F}/lwc/orderTile/orderTile.js-meta.xml`]: meta('LightningComponentBundle', '<apiVersion>61.0</apiVersion>'),
}

/** Type and name of each component of `ORG_FILES`, with the way it was made. */
export const ORG_COMPONENTS: ReadonlyArray<readonly [component: string, way: string, files: number]> = [
  ['ApexClass DiscountRules', 'apex', 2],
  ['ApexClass FeedReader', 'apex', 2],
  ['ApexClass OrderFeed', 'apex', 2],
  ['ApexClass WarehouseSync', 'apex', 2],
  ['ApexTrigger CaseTrigger', 'trigger', 2],
  ['CustomField Order__c.Discount__c', 'settings', 1],
  ['CustomObject Order__c', 'settings', 1],
  ['Flow Order_Approval', 'flow', 1],
  ['LightningComponentBundle orderTile', 'page', 3],
]

/** The passages of the vendor's notes, as the knowledge keeps them: heading and text. */
export const WINTER_NOTES: ReadonlyArray<readonly [heading: string, text: string]> = [
  ['Winter release', 'What changes for administrators and developers in this release.'],
  ['Winter release > Feeds', 'The method ConnectApi.ChatterFeeds.postFeedElement is retired in this release. Calls to it throw an exception. Use ConnectApi.ChatterFeeds.postFeedElementBatch instead.'],
  ['Winter release > Pages', 'The lightning-file-upload component shows a preview of images.'],
]
/** What is said of the components by name alone. */
export const WINTER = { touched: ['ApexClass OrderFeed', 'ApexTrigger CaseTrigger'], maybe: ['LightningComponentBundle orderTile'], byVersion: ['ApexClass WarehouseSync'] }
